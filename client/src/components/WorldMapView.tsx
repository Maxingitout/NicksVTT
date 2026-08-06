import React, { useEffect, useState } from 'react';
import { User } from '../App';

interface Props {
  user: User;
  campaignId: number;
  mapId: number;
  onOpenBattleMap: (battleMapId: number) => void;
  onBack: () => void;
  onOpenLogs: () => void;
}

interface MapItem {
  id: number;
  name: string;
  type: string;
  grid_size: number;
  image_url?: string | null;
  display_url?: string | null;
}

/**
 * WorldMapView renders a world map image for a given campaign and
 * provides a list of all battle maps in that campaign. Players and
 * DMs can click on a battle map to open it. DMs can also return to
 * the dashboard. This component fetches the world map metadata and
 * image, as well as the list of maps for the campaign.
 */
const WorldMapView: React.FC<Props> = ({ user, campaignId, mapId, onOpenBattleMap, onBack, onOpenLogs }) => {
  const [mapInfo, setMapInfo] = useState<MapItem | null>(null);
  const [battleMaps, setBattleMaps] = useState<MapItem[]>([]);
  const [zoom, setZoom] = useState(1);
  const [loadMessage, setLoadMessage] = useState('Loading world map details…');
  const [imageLoaded, setImageLoaded] = useState(false);

  // Fetch world map metadata
  useEffect(() => {
    async function fetchMap() {
      try {
        const res = await fetch(`/api/maps/${mapId}`, {
          headers: { Authorization: `Bearer ${user.token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setMapInfo(data);
          setLoadMessage('Downloading world map from R2…');
        } else {
          const body = await res.json().catch(() => ({}));
          setLoadMessage(`Map details failed (${res.status}): ${body.message || 'unknown server error'}`);
        }
      } catch (err) {
        console.error(err);
        setLoadMessage(`Map details failed: ${err instanceof Error ? err.message : 'network error'}`);
      }
    }
    fetchMap();
  }, [mapId, user.token]);

  // Fetch all maps for the campaign and filter battle maps
  useEffect(() => {
    async function fetchMaps() {
      try {
        const res = await fetch(`/api/campaigns/${campaignId}/maps`, {
          headers: { Authorization: `Bearer ${user.token}` }
        });
        if (res.ok) {
          const list: MapItem[] = await res.json();
          const battles = list.filter(m => m.type !== 'world');
          setBattleMaps(battles);
        }
      } catch (err) {
        console.error(err);
      }
    }
    fetchMaps();
  }, [campaignId, user.token]);

  return (
    <div className="vtt-world" style={{ display: 'flex', flexDirection: 'column', height: '100vh', color: '#f0f0f0' }}>
      <div className="vtt-world__bar" style={{ padding: '0.6rem' }}>
        {(user.role === 'dm' || user.role === 'co_dm') && <button onClick={onBack} style={{ marginRight: '0.5rem' }}>Campaign</button>}
        <span style={{ fontSize: '1.2rem' }}>World Map</span>
        <button onClick={onOpenLogs} style={{ marginLeft: 12 }}>Logs</button>
        <button onClick={() => setZoom(value => Math.max(0.25, value - 0.25))} style={{ marginLeft: 12 }}>−</button><span style={{ margin: '0 6px' }}>{Math.round(zoom * 100)}%</span><button onClick={() => setZoom(value => Math.min(4, value + 0.25))}>+</button>
      </div>
      <div style={{ flex: 1, display: 'flex', overflow: 'auto' }}>
        {/* Left side: world map image */}
        <div style={{ flex: 3, overflow: 'auto', padding: '0.5rem', textAlign: 'center' }}>
          {mapInfo ? (<>
            {!imageLoaded && <div style={{ padding: 24, background: '#252a35', marginBottom: 8 }}>{loadMessage}<br/><small>Large world maps can take a moment to decode after downloading.</small></div>}
            <img
              src={mapInfo.display_url || mapInfo.image_url || `/api/maps/${mapInfo.id}/image`}
              alt={mapInfo.name}
              onLoad={() => { setImageLoaded(true); setLoadMessage('World map ready'); }}
              onError={() => setLoadMessage(`The map image could not be loaded from ${mapInfo.display_url || mapInfo.image_url || 'the VTT server'}.`)}
              style={{ width: `${zoom * 100}%`, height: 'auto', border: '1px solid #444', transformOrigin: 'top left', display: imageLoaded ? 'block' : 'none' }}
            />
          </>
          ) : (
            <p>{loadMessage}</p>
          )}
        </div>
        {/* Right side: list of battle maps */}
        {(user.role === 'dm' || user.role === 'co_dm') && <div className="vtt-world__sidebar" style={{ flex: 1, padding: '0.75rem', overflowY: 'auto' }}>
          <h3>Battle Maps</h3>
          {battleMaps.length === 0 ? (
            <p style={{ color: '#888' }}>No battle maps</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {battleMaps.map(b => (
                <li key={b.id} style={{ marginBottom: '0.5rem' }}>
                  <button
                    onClick={() => onOpenBattleMap(b.id)}
                    style={{ width: '100%', textAlign: 'left', padding: '0.5rem', background: '#2a2a2a', border: 'none', borderRadius: '0.25rem', color: '#fff' }}
                  >
                    {b.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>}
      </div>
    </div>
  );
};

export default WorldMapView;
