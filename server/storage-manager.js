const { ListObjectsV2Command, DeleteObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
function protection(key, db, backupPrefix = 'vtt-backups') {
  if (key.startsWith(`${backupPrefix}/`)) return 'Disaster recovery backup; manage offline after verifying a replacement.';
  const visit = value => {
    if (typeof value === 'string') return value === key || value.endsWith('/' + key) || value.endsWith('/' + key.split('/').map(encodeURIComponent).join('/'));
    return value && typeof value === 'object' && Object.values(value).some(visit);
  };
  return visit(db) ? 'In use by campaign or character data. Remove the asset from the VTT first.' : null;
}
async function storageRequest({req, query, db, currentUser, r2, bucket, backupPrefix, publicUrl, parseJSON}) {
  if (currentUser?.role !== 'dm') return {code:403, body:{message:'Only the DM can manage bucket files'}};
  if (!r2) return {code:503, body:{message:'R2 asset storage is not configured'}};
  if (req.method === 'GET') {
    const result = await r2.send(new ListObjectsV2Command({Bucket:bucket, Prefix:String(query.prefix || ''), ContinuationToken:query.cursor || undefined, MaxKeys:100}));
    return {code:200, body:{files:(result.Contents || []).map(item=>({key:item.Key,size:item.Size,modified:item.LastModified,protected:protection(item.Key,db,backupPrefix),view_url:publicUrl && /\.(png|jpe?g|webp|gif)$/i.test(item.Key) && !item.Key.startsWith(`${backupPrefix}/`) ? `${publicUrl}/${item.Key.split('/').map(encodeURIComponent).join('/')}` : null})),cursor:result.IsTruncated?result.NextContinuationToken:null}};
  }
  if (req.method === 'DELETE') {
    const body=await parseJSON(req), key=body.key;
    if (typeof key !== 'string' || !key || body.confirmation !== key) return {code:400,body:{message:'Confirm the exact object key'}};
    const reason=protection(key,db,backupPrefix);
    if(reason) return {code:409,body:{message:reason}};
    // Historical snapshots can still refer to otherwise unused assets.
    if (body.acknowledgeRecoveryImpact !== true) return {code:400,body:{message:'Acknowledge that old backups may reference this file'}};
    await r2.send(new HeadObjectCommand({Bucket:bucket,Key:key}));
    await r2.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));
    return {code:200,body:{message:'File deleted'}};
  }
  return {code:405,body:{message:'Method not allowed'}};
}
module.exports={storageRequest,protection};
