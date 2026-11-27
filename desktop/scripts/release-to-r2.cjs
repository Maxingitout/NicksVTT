const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { S3Client, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');
const { NodeHttpHandler } = require('@smithy/node-http-handler');

const projectRoot = path.resolve(__dirname, '..');
const backendEnvPath = process.env.VTT_BACKEND_ENV || path.resolve(projectRoot, '..', 'VTT-DnD-Docker', '.env');
const releaseKind = process.argv[2] || 'patch';

function readEnv(filePath) {
  const values = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const equals = line.indexOf('=');
    if (equals < 1) continue;
    const key = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[key] = value;
  }
  return values;
}

function requireValue(values, name) {
  const value = process.env[name] || values[name];
  if (!value) throw new Error(`${name} is missing from ${backendEnvPath}`);
  return value;
}

function runNpm(args) {
  execFileSync('npm', args, { cwd: projectRoot, stdio: 'inherit', shell: true });
}

function progress(percent, message, completeLine = false) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  const width = 36;
  const filled = Math.round((value / 100) * width);
  const bar = `${'#'.repeat(filled)}${'-'.repeat(width - filled)}`;
  const line = `[${bar}] ${String(value).padStart(3)}%  ${message}`;
  if (process.stdout.isTTY && !completeLine) process.stdout.write(`\r${line.padEnd(86)}`);
  else process.stdout.write(`${line}\n`);
}

async function uploadFile(client, bucket, filePath, key, contentType, cacheControl, rangeStart, rangeEnd) {
  const size = fs.statSync(filePath).size;
  let lastPercent = -5;
  const upload = new Upload({
    client,
    queueSize: 1,
    partSize: 10 * 1024 * 1024,
    leavePartsOnError: false,
    params: { Bucket: bucket, Key: key, Body: fs.createReadStream(filePath), ContentLength: size, ContentType: contentType, CacheControl: cacheControl }
  });
  upload.on('httpUploadProgress', progress => {
    const filePercent = Math.floor(((progress.loaded || 0) / size) * 100);
    if (filePercent >= lastPercent + 5 || filePercent === 100) {
      lastPercent = filePercent;
      const overall = rangeStart + ((rangeEnd - rangeStart) * filePercent / 100);
      progressBar(overall, `Uploading ${path.basename(key)} (${filePercent}%)`);
    }
  });
  await upload.done();
  const remote = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (Number(remote.ContentLength) !== size) throw new Error(`Size verification failed for ${key}`);
  progress(rangeEnd, `Uploaded and verified ${path.basename(key)}`, true);
}

// Named separately so the SDK progress event can keep its conventional name.
const progressBar = progress;

async function main() {
  if (!/^(patch|minor|major|retry|\d+\.\d+\.\d+)$/.test(releaseKind)) throw new Error('Release must be patch, minor, major, retry, or an exact version such as 0.2.0');
  if (!fs.existsSync(backendEnvPath)) throw new Error(`Backend environment file not found: ${backendEnvPath}`);
  const env = readEnv(backendEnvPath);
  const accountId = requireValue(env, 'R2_ACCOUNT_ID');
  const bucket = requireValue(env, 'R2_BUCKET');
  const accessKeyId = requireValue(env, 'R2_ACCESS_KEY_ID');
  const secretAccessKey = requireValue(env, 'R2_SECRET_ACCESS_KEY');
  const publicUrl = requireValue(env, 'R2_PUBLIC_URL').replace(/\/$/, '');
  const prefix = String(process.env.VTT_UPDATE_PREFIX || 'app-updates/windows').replace(/^\/+|\/+$/g, '');

  if (releaseKind === 'retry') {
    progress(30, 'Retrying the existing built release', true);
  } else {
    progress(2, `Preparing ${releaseKind} release`, true);
    runNpm(['version', releaseKind, '--no-git-tag-version']);
    progress(8, 'Version updated; building application and NSIS installer', true);
    runNpm(['run', 'package:win']);
    progress(30, 'Build complete; validating release files', true);
  }

  const version = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')).version;
  const releaseDir = path.join(projectRoot, 'release');
  const manifestPath = path.join(releaseDir, 'latest.yml');
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  const installerName = manifest.match(/^path:\s*(.+)$/m)?.[1]?.trim();
  if (!installerName) throw new Error('latest.yml does not contain an installer path');
  const artifacts = [
    { name: installerName, type: 'application/vnd.microsoft.portable-executable', cache: 'public, max-age=31536000, immutable' },
    { name: `${installerName}.blockmap`, type: 'application/octet-stream', cache: 'public, max-age=31536000, immutable' },
    { name: 'latest.yml', type: 'application/yaml; charset=utf-8', cache: 'no-cache, no-store, must-revalidate' }
  ];
  for (const artifact of artifacts) if (!fs.existsSync(path.join(releaseDir, artifact.name))) throw new Error(`Release artifact not found: ${artifact.name}`);

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 10,
    requestHandler: new NodeHttpHandler({ connectionTimeout: 30000, socketTimeout: 300000 })
  });
  progress(32, `Uploading version ${version} to ${bucket}/${prefix}`, true);
  const ranges = [[32, 85], [85, 94], [94, 98]];
  for (let index = 0; index < artifacts.length; index += 1) {
    const artifact = artifacts[index];
    await uploadFile(client, bucket, path.join(releaseDir, artifact.name), `${prefix}/${artifact.name}`, artifact.type, artifact.cache, ranges[index][0], ranges[index][1]);
  }

  const manifestUrl = `${publicUrl}/${prefix}/latest.yml`;
  progress(99, 'Checking the public update feed', true);
  const response = await fetch(`${manifestUrl}?verify=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Public manifest verification returned HTTP ${response.status}`);
  if (!(await response.text()).includes(`version: ${version}`)) throw new Error('Public manifest does not report the new version');
  progress(100, `Release ${version} published successfully`, true);
  process.stdout.write(`${manifestUrl}\n`);
}

main().catch(error => {
  const details = error?.stack || error?.message || String(error);
  process.stderr.write(`Release failed: ${details}\n`);
  process.exitCode = 1;
});
