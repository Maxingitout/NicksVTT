import React, { useEffect, useState } from 'react';
import { User } from '../App';
import BucketManager from './BucketManager';

interface Props {
  user: User;
  onLogout: () => void;
  onOpenRules: () => void;
  onOpenLogs: () => void;
  onOpenDMEncounter: () => void;
  /**
   * Callback when a user selects a map.  The type parameter
   * indicates whether the selected map is a world map or battle map.
   */
  onOpenMap: (campaignId: number, mapId: number, type: string) => void;
}

interface Campaign {
  id: number;
  name: string;
  description: string;
  owner_id: number;
  active_map_id?: number | null;
}
interface MapItem {
  id: number;
  name: string;
  type: string;
  grid_size: number;
}
interface MapUploadState {
  campaignId: number;
  stage: 'reading' | 'uploading' | 'saving' | 'success' | 'error';
  percent: number;
  message: string;
}
interface ManagedUser {
  id: number;
  username: string;
  role: string;
  created_at: number | null;
  last_login_at: number | null;
  online: boolean;
  data: { characters: number; token_profiles: number; tokens: number; roll_logs: number; campaigns: number };
}

const getImageDimensions = (dataUrl: string): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('The selected image could not be read'));
    image.src = dataUrl;
  });

const Dashboard: React.FC<Props> = ({ user, onLogout, onOpenRules, onOpenLogs, onOpenDMEncounter, onOpenMap }) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [maps, setMaps] = useState<Record<number, MapItem[]>>({});
  const [newCampaignName, setNewCampaignName] = useState('');
  const [error, setError] = useState('');
  const [mapUpload, setMapUpload] = useState<MapUploadState | null>(null);
  const [mapTabs, setMapTabs] = useState<Record<number, 'world' | 'city' | 'dungeon'>>({});
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);

  useEffect(() => {
    if (user.role === 'player' || user.role === 'observer') {
      fetch('/api/player-view', { headers: { Authorization: `Bearer ${user.token}` } }).then(async response => { if (!response.ok) throw new Error('No campaign view is available'); return response.json(); }).then(view => { const map = view.activeMap || view.worldMap; if (map) onOpenMap(view.campaignId, map.id, map.type); else setError('The DM has not uploaded any maps yet.'); }).catch(err => setError(err.message));
    } else {
      fetchCampaigns();
      if (user.role === 'dm') fetchUsers();
    }
  }, []);

  if (user.role === 'player' || user.role === 'observer') return <div style={{ minHeight: '100vh', background: '#151922', color: '#fff', display: 'grid', placeItems: 'center' }}><div style={{ textAlign: 'center' }}><h2>Entering campaign…</h2><p>{error || 'Loading the map selected by your DM.'}</p><button onClick={onLogout}>Logout</button></div></div>;

  const fetchCampaigns = async () => {
    try {
      const res = await fetch('/api/campaigns', {
        headers: {
          Authorization: `Bearer ${user.token}`
        }
      });
      const data = await res.json();
      setCampaigns(data);
      // Fetch maps for each campaign
      for (const c of data) {
        fetchMaps(c.id);
      }
    } catch (err) {
      console.error(err);
    }
  };
  const fetchUsers = async () => {
    const response = await fetch('/api/admin/users', { headers: { Authorization: `Bearer ${user.token}` } });
    if (response.ok) setManagedUsers(await response.json());
  };
  const handleDeleteUser = async (managedUser: ManagedUser) => {
    if (!window.confirm(`Permanently delete “${managedUser.username}” and all of their character, token, and roll data? This cannot be undone.`)) return;
    setDeletingUserId(managedUser.id);
    const response = await fetch(`/api/admin/users/${managedUser.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${user.token}` } });
    const body = await response.json().catch(() => ({}));
    setDeletingUserId(null);
    if (!response.ok) { setError(body.message || `Could not delete ${managedUser.username}`); return; }
    setError('');
    await fetchUsers();
  };
  const fetchMaps = async (campaignId: number) => {
    const res = await fetch(`/api/campaigns/${campaignId}/maps`, {
      headers: {
        Authorization: `Bearer ${user.token}`
      }
    });
    if (res.ok) {
      const items = await res.json();
      setMaps(prev => ({ ...prev, [campaignId]: items }));
    }
  };
  const handleCreateCampaign = async () => {
    if (!newCampaignName) return;
    try {
      const res = await fetch('/api/campaigns', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`
        },
        body: JSON.stringify({ name: newCampaignName })
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.message || 'Failed to create campaign');
        return;
      }
      setNewCampaignName('');
      fetchCampaigns();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteCampaign = async (id: number) => {
    if (!window.confirm('Delete campaign?')) return;
    await fetch(`/api/campaigns/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user.token}` }
    });
    fetchCampaigns();
  };

  const handleDeleteMap = async (campaignId: number, map: MapItem) => {
    if (!window.confirm(`Remove “${map.name}” and its tokens/map state? Its R2 image will remain available in the map library.`)) return;
    const response = await fetch(`/api/maps/${map.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${user.token}` } });
    if (response.ok) {
      await fetchMaps(campaignId);
      return;
    }
    const body = await response.json().catch(() => ({}));
    setError(body.message || `Could not delete ${map.name}`);
  };

  const handleUploadMap = async (campaignId: number) => {
    // Show file input and upload map as base64 JSON
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 35 * 1024 * 1024) {
        setMapUpload({ campaignId, stage: 'error', percent: 0, message: 'Map is larger than 35 MB. Convert it to WebP or reduce its dimensions before uploading.' });
        return;
      }
      const namePrompt = prompt('Map name?');
      const typePrompt = prompt('Map type (world, city or dungeon)?', 'dungeon');
      const gridPrompt = prompt('Grid size in pixels (e.g., 50)?', '50');
      const reader = new FileReader();
      setMapUpload({ campaignId, stage: 'reading', percent: 0, message: `Reading ${file.name}…` });
      reader.onprogress = event => {
        if (event.lengthComputable) setMapUpload({ campaignId, stage: 'reading', percent: Math.round((event.loaded / event.total) * 100), message: `Reading ${file.name}…` });
      };
      reader.onerror = () => setMapUpload({ campaignId, stage: 'error', percent: 0, message: 'The selected file could not be read.' });
      reader.onload = async (ev) => {
        const dataUrl = ev.target?.result as string;
        if (!dataUrl) return;
        let dimensions: { width: number; height: number };
        try {
          dimensions = await getImageDimensions(dataUrl);
        } catch (err) {
          setMapUpload({ campaignId, stage: 'error', percent: 0, message: err instanceof Error ? err.message : 'The selected image could not be read' });
          return;
        }
        const body = {
          campaignId: campaignId,
          name: namePrompt || file.name,
          type: ['world', 'city', 'town', 'dungeon'].includes((typePrompt || '').toLowerCase()) ? ((typePrompt || '').toLowerCase() === 'town' ? 'city' : (typePrompt || '').toLowerCase()) : 'dungeon',
          gridSize: parseInt(gridPrompt || '50', 10),
          width: dimensions.width,
          height: dimensions.height,
          imageData: dataUrl
        };
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/maps/upload');
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.setRequestHeader('Authorization', `Bearer ${user.token}`);
        xhr.timeout = 5 * 60 * 1000;
        xhr.upload.onprogress = event => {
          if (event.lengthComputable) setMapUpload({ campaignId, stage: 'uploading', percent: Math.round((event.loaded / event.total) * 100), message: 'Uploading map…' });
        };
        xhr.upload.onload = () => setMapUpload({ campaignId, stage: 'saving', percent: 100, message: 'Upload received; saving image to R2…' });
        xhr.onerror = () => setMapUpload({ campaignId, stage: 'error', percent: 0, message: 'Upload failed before reaching the VTT. Check the tunnel and try again.' });
        xhr.ontimeout = () => setMapUpload({ campaignId, stage: 'error', percent: 0, message: 'Upload timed out after five minutes.' });
        xhr.onload = async () => {
          let response: any = {};
          try { response = JSON.parse(xhr.responseText || '{}'); } catch {}
          if (xhr.status >= 200 && xhr.status < 300) {
            await fetchMaps(campaignId);
            setMapUpload({ campaignId, stage: 'success', percent: 100, message: `${body.name} uploaded to R2 successfully.` });
          } else {
            setMapUpload({ campaignId, stage: 'error', percent: 0, message: `Map upload failed: ${response.message || `server returned ${xhr.status}`}` });
          }
        };
        setMapUpload({ campaignId, stage: 'uploading', percent: 0, message: 'Starting upload…' });
        xhr.send(JSON.stringify(body));
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  return (
    <div style={{ minHeight: '100vh', background: '#1a1a1a', color: '#f0f0f0', padding: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2>Campaigns</h2>
          <div>
            <button onClick={onOpenRules} style={{ marginRight: '0.5rem', padding: '0.5rem 1rem' }}>
              5E Rules
            </button>
            <button onClick={onOpenLogs} style={{ marginRight: '0.5rem', padding: '0.5rem 1rem' }}>Roll Logs</button>
            <button onClick={() => { const campaign=campaigns[0]; if(!campaign)return; const available=maps[campaign.id]||[]; const selected=available.find(map=>map.id===campaign.active_map_id)||available.find(map=>map.type==='world')||available[0]; if(selected)onOpenMap(campaign.id,selected.id,selected.type); }} style={{ marginRight: '0.5rem', padding: '0.5rem 1rem' }}>Open DM Table</button>
            <button onClick={onLogout} style={{ marginRight: '1rem', padding: '0.5rem 1rem' }}>
              Logout
            </button>
            {(user.role === 'dm' || user.role === 'co_dm') && (
              <>
                <input
                  type="text"
                  placeholder="New campaign"
                  value={newCampaignName}
                  onChange={e => setNewCampaignName(e.target.value)}
                  style={{ marginRight: '0.5rem' }}
                />
                <button onClick={handleCreateCampaign} style={{ padding: '0.5rem 1rem' }}>Create</button>
              </>
            )}
          </div>
        </div>
      {error && <p style={{ color: '#e57373' }}>{error}</p>}
      {user.role === 'dm' && <BucketManager user={user} campaigns={campaigns} onMapImported={fetchMaps} />}
      {campaigns.map(c => (
        <div className="folio" key={c.id} style={{ borderRadius: '0.25rem', marginBottom: '0.75rem', padding: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>{c.name}</strong>
              <small style={{ marginLeft: '0.5rem', color: '#aaa' }}>
                (ID: {c.id})
              </small>
            </div>
            {(user.role === 'dm' || user.role === 'co_dm') && c.owner_id === user.id && (
              <button onClick={() => handleDeleteCampaign(c.id)} style={{ padding: '0.25rem 0.5rem' }}>Delete</button>
            )}
          </div>
          {/* Maps grouped by campaign-map category. Legacy town maps appear under Cities. */}
          <div style={{ marginTop: '0.5rem', marginLeft: '1rem' }}>
            <div style={{display:'flex',gap:6,marginBottom:8}}>
              {(['world','city','dungeon'] as const).map(category=><button key={category} onClick={()=>setMapTabs(current=>({...current,[c.id]:category}))} disabled={(mapTabs[c.id]||'world')===category}>{category==='world'?'World Map':category==='city'?'City Maps':'Dungeon Maps'}</button>)}
            </div>
            {maps[c.id] && maps[c.id].length > 0 ? (
              maps[c.id].filter(m=>{const tab=mapTabs[c.id]||'world';return tab==='city'?m.type==='city'||m.type==='town':m.type===tab}).length ? maps[c.id].filter(m=>{const tab=mapTabs[c.id]||'world';return tab==='city'?m.type==='city'||m.type==='town':m.type===tab}).map(m => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                  <span>{m.name}</span><div><button onClick={() => onOpenMap(c.id, m.id, m.type)} style={{ marginRight: '0.5rem' }}>Open</button>{c.owner_id === user.id&&<button onClick={()=>handleDeleteMap(c.id,m)} style={{background:'#7a3030',color:'#fff'}}>Delete</button>}</div>
                </div>
              )) : <p style={{color:'#888'}}>No maps in this category</p>
            ) : (
              <p style={{ color: '#888' }}>No maps</p>
            )}
            {(user.role === 'dm' || user.role === 'co_dm') && c.owner_id === user.id && (
              <>
                <button disabled={mapUpload?.campaignId === c.id && !['success', 'error'].includes(mapUpload.stage)} onClick={() => handleUploadMap(c.id)} style={{ marginTop: '0.5rem' }}>Upload Map</button>
                {mapUpload?.campaignId === c.id && <div style={{ marginTop: 8, maxWidth: 520, padding: 10, borderRadius: 6, background: mapUpload.stage === 'error' ? '#4a2020' : mapUpload.stage === 'success' ? '#173f2a' : '#252c3a' }}>
                  <div style={{ marginBottom: 6 }}>{mapUpload.message}</div>
                  {!['success', 'error'].includes(mapUpload.stage) && <div style={{ height: 10, overflow: 'hidden', borderRadius: 5, background: '#111' }}><div style={{ height: '100%', width: `${mapUpload.percent}%`, background: '#5fa8ff', transition: 'width .15s' }} /></div>}
                  <small>{mapUpload.stage === 'saving' ? 'The browser upload is complete. Keep this page open while R2 finishes.' : `${mapUpload.percent}%`}</small>
                </div>}
              </>
            )}
          </div>
        </div>
      ))}
      {user.role === 'dm' && <section className="folio user-manager" style={{ borderRadius: '0.25rem', padding: '0.9rem' }}>
        <div className="user-manager__heading">
          <div><h3>User accounts</h3><p>Registered accounts that have used this VTT. Deleting an account also removes its character, token profile, owned tokens, and roll history.</p></div>
          <button onClick={fetchUsers}>Refresh</button>
        </div>
        <div className="user-manager__list">
          {managedUsers.map(managedUser => {
            const itemCount = managedUser.data.characters + managedUser.data.token_profiles + managedUser.data.tokens + managedUser.data.roll_logs;
            return <article key={managedUser.id} className="user-manager__row">
              <span className={managedUser.online ? 'user-status user-status--online' : 'user-status'} title={managedUser.online ? 'Online now' : 'Offline'} />
              <span><strong>{managedUser.username}</strong><small>{managedUser.role} · {managedUser.last_login_at ? `Last login ${new Date(managedUser.last_login_at).toLocaleString()}` : 'No recorded login yet'}</small></span>
              <small>{itemCount} data item{itemCount === 1 ? '' : 's'}{managedUser.data.campaigns ? ` · ${managedUser.data.campaigns} campaign${managedUser.data.campaigns === 1 ? '' : 's'}` : ''}</small>
              <button disabled={managedUser.id === user.id || deletingUserId === managedUser.id || managedUser.data.campaigns > 0} title={managedUser.id === user.id ? 'You cannot delete your current account' : managedUser.data.campaigns ? 'Delete this user’s campaigns first' : ''} onClick={() => handleDeleteUser(managedUser)}>{deletingUserId === managedUser.id ? 'Deleting…' : managedUser.id === user.id ? 'Current account' : 'Delete user & data'}</button>
            </article>;
          })}
          {!managedUsers.length && <p>No user accounts found.</p>}
        </div>
      </section>}
    </div>
  );
};

export default Dashboard;
