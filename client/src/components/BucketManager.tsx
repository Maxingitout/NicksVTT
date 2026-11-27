import React, { useState } from 'react';
import { User } from '../App';

type FileItem = { view_url?: string | null; key: string; size: number; modified: string; protected: string | null };
type Campaign = { id: number; name: string };

export default function BucketManager({ user, campaigns, onMapImported }: { user: User; campaigns: Campaign[]; onMapImported: (campaignId: number) => void }) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [prefix, setPrefix] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<FileItem | null>(null);
  const [campaignId, setCampaignId] = useState('');
  const [mapName, setMapName] = useState('');
  const [mapType, setMapType] = useState('dungeon');
  const [gridSize, setGridSize] = useState('50');

  const load = async (next?: string) => {
    setBusy(true); setStatus('');
    try {
      const response = await fetch('/api/storage/files?' + new URLSearchParams({ prefix, ...(next ? { cursor: next } : {}) }), { headers: { Authorization: `Bearer ${user.token}` } });
      const body = await response.json();
      if (!response.ok) throw Error(body.message);
      setFiles(old => next ? [...old, ...body.files] : body.files); setCursor(body.cursor);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Unable to load files'); }
    finally { setBusy(false); }
  };

  const remove = async (file: FileItem) => {
    if (!confirm(`Permanently delete ${file.key}? Older backups may still need this file. This cannot be undone.`)) return;
    setBusy(true);
    try {
      const response = await fetch('/api/storage/files', { method: 'DELETE', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: file.key, confirmation: file.key, acknowledgeRecoveryImpact: true }) });
      const body = await response.json(); if (!response.ok) throw Error(body.message);
      setFiles(old => old.filter(item => item.key !== file.key)); setStatus(body.message);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Delete failed'); }
    finally { setBusy(false); }
  };

  const beginImport = (file: FileItem) => {
    setSelected(file); setCampaignId(String(campaigns[0]?.id || ''));
    setMapName(file.key.split('/').pop()?.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') || 'R2 map');
    setMapType('dungeon'); setGridSize('50'); setStatus('');
  };

  const importMap = async (event: React.FormEvent) => {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setStatus('Reading image dimensions and creating map…');
    try {
      const response = await fetch('/api/maps/import-r2', { method: 'POST', headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: selected.key, campaignId: Number(campaignId), name: mapName, type: mapType, gridSize: Number(gridSize) }) });
      const body = await response.json(); if (!response.ok) throw Error(body.message);
      setSelected(null); setStatus(`${body.name} added to the campaign from R2.`); onMapImported(Number(campaignId)); void load();
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Map import failed'); }
    finally { setBusy(false); }
  };

  return <section style={{ margin: '16px 0', padding: 12, border: '1px solid #657085', borderRadius: 8 }}>
    <button onClick={() => { setOpen(!open); if (!open) void load(); }}>R2 map library {open ? '▴' : '▾'}</button>
    {open && <>
      <p>Reuse an existing R2 image as a map or manage unused bucket files. Importing does not re-upload the original image.</p>
      <form onSubmit={event => { event.preventDefault(); void load(); }}><label>Folder or filename prefix <input value={prefix} onChange={event => setPrefix(event.target.value)} /></label> <button disabled={busy}>Search / Refresh</button></form>
      <p role="status">{busy ? 'Working…' : status}</p>
      <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', textAlign: 'left' }}><thead><tr><th>File</th><th>Size</th><th>Modified</th><th>Actions</th></tr></thead><tbody>{files.map(file => <tr key={file.key}><td style={{ overflowWrap: 'anywhere' }}>{file.view_url ? <a href={file.view_url} target="_blank" rel="noreferrer">{file.key}</a> : file.key}</td><td>{(file.size / 1024).toFixed(1)} KB</td><td>{new Date(file.modified).toLocaleString()}</td><td>{file.view_url && <button disabled={busy || !campaigns.length} onClick={() => beginImport(file)}>Use as map</button>} {file.protected ? <small>{file.protected}</small> : <button disabled={busy} onClick={() => void remove(file)}>Delete</button>}</td></tr>)}</tbody></table></div>
      {!busy && !files.length && <p>No matching files.</p>}{cursor && <button disabled={busy} onClick={() => void load(cursor)}>Load more</button>}
    </>}
    {selected && <div style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,.78)', display: 'grid', placeItems: 'center' }}><form onSubmit={importMap} style={{ width: 420, maxWidth: '90vw', background: '#252a35', padding: 18, borderRadius: 8, display: 'grid', gap: 10 }}>
      <h3 style={{ margin: 0 }}>Use existing R2 image as map</h3><small style={{ overflowWrap: 'anywhere' }}>{selected.key}</small>
      <label>Campaign<select required value={campaignId} onChange={event => setCampaignId(event.target.value)}>{campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
      <label>Map name<input required value={mapName} onChange={event => setMapName(event.target.value)} /></label>
      <label>Map type<select value={mapType} onChange={event => setMapType(event.target.value)}><option value="dungeon">Dungeon / battle map</option><option value="city">City / town map</option><option value="world">World map</option></select></label>
      <label>Grid size in pixels<input required type="number" min="5" max="500" value={gridSize} onChange={event => setGridSize(event.target.value)} /></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><button type="button" disabled={busy} onClick={() => setSelected(null)}>Cancel</button><button disabled={busy}>{busy ? 'Adding…' : 'Add map from R2'}</button></div>
    </form></div>}
  </section>;
}
