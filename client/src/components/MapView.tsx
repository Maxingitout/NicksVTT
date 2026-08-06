import React, { useEffect, useRef, useState } from 'react';
import { User } from '../App';
import CharacterPanel, { CharacterData } from './CharacterPanel';
import SpellSearch from './SpellSearch';
import { Spell } from '../spellCatalog';
import DiceTray, { RollRequest } from './DiceTray';

/**
 * A simplified map view that eschews PixiJS in favour of native DOM
 * elements.  The map is rendered as an HTML image and tokens are
 * absolutely positioned images within a scaling and translating
 * wrapper.  Panning is accomplished by dragging the background,
 * zooming with the mouse wheel, and tokens can be dragged and
 * dropped.  Reveal (fog-of-war) and measurement tools are also
 * supported using HTML5 Canvas and SVG overlays.  This approach
 * avoids the heavy overhead of a WebGL renderer and should
 * eliminate the jank experienced when moving tokens in the PixiJS
 * implementation.
 */

interface Props {
  user: User;
  campaignId: number;
  mapId: number;
  onBack: () => void;
  onOpenWorld: (worldMapId: number) => void;
  onOpenLogs: () => void;
  onPublishedMap: (mapId: number, type: string) => void;
}

interface MapInfo {
  id: number;
  name: string;
  filename: string;
  image_url?: string | null;
  type: string;
  width: number;
  height: number;
  grid_size: number;
  darkness?: boolean;
}

interface TokenData {
  id: number;
  map_id: number;
  owner_id: number | null;
  name: string;
  image: string | null;
  image_url?: string | null;
  x: number;
  y: number;
  size: number;
  rotation: number;
  hp: number | null;
  ac: number | null;
  initiative: number | null;
  notes: string;
  conditions: string[] | string;
  visible: number;
  vision_range?: number;
  statblock?: { attack_name?: string; attack_bonus?: number; damage?: string; speed?: number; category?: string } | null;
  category?: string;
  owner_username?: string | null;
}
interface WallData { id:number; map_id:number; x1:number; y1:number; x2:number; y2:number; type:'wall'|'door'; open:boolean; }
interface PointerData { x:number; y:number; user_id:number; username:string; updated_at:number; }

interface FogShape {
  id: number;
  map_id: number;
  shape: string; // JSON string
  mode?: 'create' | 'reveal';
}

interface InitiativeState {
  order: number[];
  current: number;
  round: number;
}

const MapView: React.FC<Props> = ({ user, campaignId, mapId, onBack, onOpenWorld, onOpenLogs, onPublishedMap }) => {
  // Refs to DOM elements
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const measureSvgRef = useRef<SVGSVGElement | null>(null);

  // Data state
  const [mapInfo, setMapInfo] = useState<MapInfo | null>(null);
  const [tokens, setTokens] = useState<TokenData[]>([]);
  const [fog, setFog] = useState<FogShape[]>([]);
  const [walls, setWalls] = useState<WallData[]>([]);
  const [livePointer,setLivePointer]=useState<PointerData|null>(null);
  const [monsterPresets,setMonsterPresets]=useState<any[]>([]); const [monsterCategory,setMonsterCategory]=useState('Undead');
  const [initiative, setInitiative] = useState<InitiativeState>({ order: [], current: 0, round: 1 });
  const [selectedTokenId, setSelectedTokenId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string>('');
  const [character, setCharacter] = useState<CharacterData | null>(null);
  const [rollRequest, setRollRequest] = useState<RollRequest | null>(null);
  const queueRoll = (label: string, sides: number, modifier = 0, count = 1) => setRollRequest({ id: Date.now() + Math.random(), label, sides, modifier, count });
  const persistCharacter = (next: CharacterData) => {
    setCharacter(next);
    fetch(`/api/characters/${user.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify(next) });
  };
  const castSpell = (spell: Spell, rollAttack = false) => {
    if (!character) return;
    if (spell.level > 0) {
      const key = String(spell.level); const slot = character.spell_slots[key] || { max: 0, remaining: 0 };
      if (slot.remaining < 1) return;
      persistCharacter({ ...character, spell_slots: { ...character.spell_slots, [key]: { ...slot, remaining: slot.remaining - 1 } } });
    }
    if (rollAttack) queueRoll(`${spell.name} spell attack`, 20, character.spell_attack_bonus);
  };
  const weaponAttackModifier = (value: string) => Number((String(value || '').match(/[+-]?\d+/) || ['0'])[0]);
  const weaponDamage = (value: string) => {
    const match = String(value || '').match(/(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?/i);
    if (!match) return null;
    return { count: Number(match[1]), sides: Number(match[2]), modifier: match[4] ? Number(match[4]) * (match[3] === '-' ? -1 : 1) : 0 };
  };
  const [tool, setTool] = useState<'pan' | 'token' | 'pointer' | 'fog' | 'reveal' | 'measure' | 'wall' | 'door'>('pan');
  // Transformation state for panning/zooming
  const [translate, setTranslate] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const liveTranslateRef=useRef<{x:number;y:number}>({x:0,y:0});
  const [scale, setScale] = useState<number>(1);
  const [gridDraft, setGridDraft] = useState<number>(50);
  const [gridMessage, setGridMessage] = useState<string>('');
  const [viewMode, setViewMode] = useState<'battle' | 'world'>('battle');
  const [worldMapInfo, setWorldMapInfo] = useState<MapInfo | null>(null);
  // Measurement state
  const [measure, setMeasure] = useState<{ start: { x: number; y: number } | null; end: { x: number; y: number } | null }>({ start: null, end: null });
  // Reveal state (temporary rectangle while dragging)
  const [revealRect, setRevealRect] = useState<{ start: { x: number; y: number }; current: { x: number; y: number } } | null>(null);
  const [wallDraft, setWallDraft] = useState<{ start:{x:number;y:number}; current:{x:number;y:number} } | null>(null);

  // Refs for event handling
  const toolRef = useRef(tool);
  const draggingTokenIdRef = useRef<number | null>(null);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panningRef = useRef<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerSentRef=useRef(0);
  const rightPointerRef=useRef(false); const tokenPreviewRef=useRef(false); const tokenOriginRef=useRef<{x:number;y:number}|null>(null);

  // Track live position of the currently dragged token to avoid
  // re-rendering during dragging.  This map stores temporary x/y
  // coordinates keyed by token id.  On drag end, we commit these
  // positions to state.
  const draggingTokenPosRef = useRef<Record<number, { x: number; y: number }>>({});
  const hasFittedMapRef = useRef(false);

  // Sync toolRef with current tool
  useEffect(() => {
    toolRef.current = tool;
    if (tool !== 'measure') {
      // Clear measurement when switching tools
      setMeasure({ start: null, end: null });
    }
    if (tool !== 'reveal' && tool !== 'fog') {
      // Clear temporary reveal rectangle
      setRevealRect(null);
    }
  }, [tool]);

  // Load map info once
  useEffect(() => {
    async function fetchMap() {
      try {
        setLoadError('');
        hasFittedMapRef.current = false;
        const res = await fetch(`/api/maps/${mapId}`, { headers: { Authorization: `Bearer ${user.token}` } });
        if (!res.ok) throw new Error(`Map metadata failed to load (${res.status})`);
        const data = await res.json();
        setMapInfo(data);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Map failed to load');
      }
    }
    fetchMap();
  }, [mapId, user.token]);
  useEffect(()=>{if(user.role==='dm'||user.role==='co_dm')fetch('/api/monster-presets',{headers:{Authorization:`Bearer ${user.token}`}}).then(r=>r.json()).then(setMonsterPresets);},[user.role,user.token]);

  useEffect(() => { if (mapInfo) setGridDraft(mapInfo.grid_size); }, [mapInfo?.id, mapInfo?.grid_size]);
  useEffect(()=>{liveTranslateRef.current=translate;},[translate]);
  useEffect(() => {
    fetch(`/api/campaigns/${campaignId}/maps`, { headers: { Authorization: `Bearer ${user.token}` } })
      .then(response => response.ok ? response.json() : [])
      .then((maps: MapInfo[]) => setWorldMapInfo(maps.find(map => map.type === 'world') || null))
      .catch(() => setWorldMapInfo(null));
  }, [campaignId, user.token, mapId]);

  // A player waiting on the world map is moved into the encounter as soon as
  // the DM publishes one. The surrounding character/dice layout never changes.
  useEffect(() => {
    if (user.role !== 'player' || !mapInfo) return;
    const checkPublished = async () => { const response = await fetch('/api/player-view', { headers: { Authorization: `Bearer ${user.token}` } }); if (!response.ok) return; const view = await response.json(); const target = view.activeMap || view.worldMap; if (target && target.id !== mapId) onPublishedMap(target.id, target.type); };
    const timer = window.setInterval(checkPublished, 2500); return () => window.clearInterval(timer);
  }, [user.role, user.token, mapInfo?.type, mapId, onPublishedMap]);

  const handleMapImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const image = e.currentTarget;
    const naturalWidth = image.naturalWidth;
    const naturalHeight = image.naturalHeight;
    if (!naturalWidth || !naturalHeight) return;

    setMapInfo(current => current
      ? { ...current, width: naturalWidth, height: naturalHeight }
      : current);

    if (!hasFittedMapRef.current && containerRef.current) {
      const viewport = containerRef.current.getBoundingClientRect();
      const availableWidth = Math.max(1, viewport.width - 32);
      const availableHeight = Math.max(1, viewport.height - 32);
      const fittedScale = Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight);
      setScale(fittedScale);
      setTranslate({
        x: Math.max(16, (viewport.width - naturalWidth * fittedScale) / 2),
        y: Math.max(16, (viewport.height - naturalHeight * fittedScale) / 2),
      });
      hasFittedMapRef.current = true;
    }
  };

  // Fetch tokens, fog, initiative periodically.  To avoid janky
  // movement, we skip updating tokens while a drag is in progress.
  useEffect(() => {
    let mounted = true;
    const fetchData = async () => {
      try {
        // Always fetch fog and initiative; they don't interfere with dragging
        const [fRes, iRes, wRes, pRes] = await Promise.all([
          fetch(`/api/maps/${mapId}/fog`, { headers: { Authorization: `Bearer ${user.token}` } }),
          fetch(`/api/maps/${mapId}/initiative`, { headers: { Authorization: `Bearer ${user.token}` } }),
          fetch(`/api/maps/${mapId}/walls`, { headers: { Authorization: `Bearer ${user.token}` } }),
          fetch(`/api/maps/${mapId}/pointer`, { headers: { Authorization: `Bearer ${user.token}` } }),
        ]);
        if (!mounted) return;
        if (fRes.ok) {
          const list = await fRes.json();
          setFog(list);
        }
        if (iRes.ok) {
          const state = await iRes.json();
          setInitiative(state);
        }
        if (wRes.ok) setWalls(await wRes.json());
        if (pRes.ok) { const pointer=await pRes.json(); setLivePointer(pointer&&Date.now()-pointer.updated_at<5000?pointer:null); }
        // Only fetch tokens if not currently dragging; otherwise wait
        if (!draggingTokenIdRef.current) {
          const tRes = await fetch(`/api/maps/${mapId}/tokens`, { headers: { Authorization: `Bearer ${user.token}` } });
          if (tRes.ok) {
            const list = await tRes.json();
            setTokens(list);
          }
        }
      } catch (err) {
        console.error(err);
      }
    };
    // Initial fetch
    fetchData();
    // Poll every 3 seconds to reduce network churn
    const interval = setInterval(fetchData, 3000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [mapId, user.token]);

  // Draw opaque fog for players and a translucent fog indicator for the DM.
  useEffect(() => {
    const canvas = fogCanvasRef.current;
    const info = mapInfo;
    if (!canvas || !info) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = info.width;
    canvas.height = info.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const isDM = user.role === 'dm' || user.role === 'co_dm';
    const fogColour = isDM ? 'rgba(90,90,90,0.48)' : 'rgba(0,0,0,1)';
    // Maps begin fully fogged. Operations are replayed in order so a DM can
    // reveal an area and later create fog over it again.
    ctx.fillStyle = fogColour;
    if (info.type === 'dungeon' && info.darkness !== false) ctx.fillRect(0, 0, canvas.width, canvas.height);
    fog.forEach(record => {
      try {
        const shape = JSON.parse(record.shape);
        ctx.globalCompositeOperation = record.mode === 'create' ? 'source-over' : 'destination-out';
        ctx.fillStyle = fogColour;
        ctx.beginPath();
        if (shape.type === 'rect') {
          ctx.rect(shape.x, shape.y, shape.width, shape.height);
        } else if (shape.type === 'circle') {
          ctx.arc(shape.x, shape.y, shape.radius, 0, Math.PI * 2);
        } else if (shape.type === 'polygon' && shape.points) {
          const pts: number[] = shape.points;
          if (pts.length >= 2) {
            ctx.moveTo(pts[0], pts[1]);
            for (let i = 2; i < pts.length; i += 2) {
              ctx.lineTo(pts[i], pts[i + 1]);
            }
            ctx.closePath();
          }
        }
        ctx.fill();
      } catch (e) {
        console.error('Invalid fog shape', record.shape);
      }
    });
    if (!isDM && info.type === 'dungeon' && info.darkness !== false) {
      const owned = tokens.find(token => token.owner_id === user.id);
      if (owned) {
        const radius = ((owned.vision_range ?? 30) / 5) * info.grid_size;
        const blockers = walls.filter(wall => wall.type === 'wall' || !wall.open);
        const points: {x:number;y:number}[] = [];
        for (let degree = 0; degree < 360; degree += 2) {
          const angle = degree * Math.PI / 180; const dx = Math.cos(angle); const dy = Math.sin(angle); let distance = radius;
          blockers.forEach(wall => { const sx=wall.x2-wall.x1, sy=wall.y2-wall.y1; const denominator=dx*sy-dy*sx; if(Math.abs(denominator)<0.00001)return; const qx=wall.x1-owned.x, qy=wall.y1-owned.y; const t=(qx*sy-qy*sx)/denominator; const u=(qx*dy-qy*dx)/denominator; if(t>=0&&u>=0&&u<=1) distance=Math.min(distance,t); });
          points.push({x:owned.x+dx*distance,y:owned.y+dy*distance});
        }
        ctx.globalCompositeOperation='destination-out'; ctx.beginPath(); points.forEach((point,index)=>index?ctx.lineTo(point.x,point.y):ctx.moveTo(point.x,point.y)); ctx.closePath(); ctx.fill();
      }
    }
    // Reset composite operation
    ctx.globalCompositeOperation = 'source-over';
  }, [fog, mapInfo, user.role, user.id, tokens, walls]);

  // Draw measurement line on SVG
  useEffect(() => {
    const svg = measureSvgRef.current;
    const info = mapInfo;
    if (!svg || !info) return;
    // Clear existing elements
    while (svg.lastChild) svg.removeChild(svg.lastChild);
    if (measure.start && measure.end) {
      const { start, end } = measure;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', start.x.toString());
      line.setAttribute('y1', start.y.toString());
      line.setAttribute('x2', end.x.toString());
      line.setAttribute('y2', end.y.toString());
      line.setAttribute('stroke', '#ffff00');
      line.setAttribute('stroke-width', '2');
      svg.appendChild(line);
      // Compute distance in feet (5 feet per grid square)
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const squares = Math.sqrt(dx * dx + dy * dy) / (info.grid_size || 50);
      const distance = squares * 5;
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.textContent = distance.toFixed(1) + ' ft';
      text.setAttribute('x', ((start.x + end.x) / 2).toString());
      text.setAttribute('y', ((start.y + end.y) / 2 - 5).toString());
      text.setAttribute('fill', '#ffffaa');
      text.setAttribute('font-size', '12');
      text.setAttribute('text-anchor', 'middle');
      svg.appendChild(text);
    }
  }, [measure, mapInfo]);

  // Helper to convert screen coordinates to map coordinates
  const screenToMap = (clientX: number, clientY: number) => {
    const { x: tx, y: ty } = liveTranslateRef.current;
    const s = scale;
    const container = containerRef.current;
    if (!container) return { x: 0, y: 0 };
    // Determine position within container
    const rect = container.getBoundingClientRect();
    const offsetX = clientX - rect.left;
    const offsetY = clientY - rect.top;
    return { x: (offsetX - tx) / s, y: (offsetY - ty) / s };
  };

  // Helper to pan by delta
  const panBy = (dx: number, dy: number) => {
    setTranslate(prev => ({ x: prev.x + dx, y: prev.y + dy }));
  };

  // Handle mouse down on container for panning, reveal, measure
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    e.preventDefault();
    // If clicking on a token, let token handler handle it
    const target = e.target as HTMLElement;
    if (target.dataset.tokenId) {
      return;
    }
    const currentTool = toolRef.current;
    if(e.button===2){e.preventDefault();rightPointerRef.current=true;const pos=screenToMap(e.clientX,e.clientY);setLivePointer({...pos,user_id:user.id,username:user.username,updated_at:Date.now()});return;}
    if (currentTool === 'pan') {
      panningRef.current = true;
      panStartRef.current = { x: e.clientX - liveTranslateRef.current.x, y: e.clientY - liveTranslateRef.current.y };
    } else if (currentTool === 'measure') {
      const pos = screenToMap(e.clientX, e.clientY);
      setMeasure({ start: pos, end: pos });
    } else if ((currentTool === 'reveal' || currentTool === 'fog') && (user.role === 'dm' || user.role === 'co_dm')) {
      const pos = screenToMap(e.clientX, e.clientY);
      setRevealRect({ start: pos, current: pos });
    } else if ((currentTool === 'wall' || currentTool === 'door') && (user.role === 'dm' || user.role === 'co_dm')) {
      const pos=screenToMap(e.clientX,e.clientY); setWallDraft({start:pos,current:pos});
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    const currentTool = toolRef.current;
    if(rightPointerRef.current){const pos=screenToMap(e.clientX,e.clientY);const pointer={...pos,user_id:user.id,username:user.username,updated_at:Date.now()};setLivePointer(pointer);if(Date.now()-pointerSentRef.current>80){pointerSentRef.current=Date.now();fetch(`/api/maps/${mapId}/pointer`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify(pos)});}return;}
    if (draggingTokenIdRef.current) {
      const token=tokens.find(item=>item.id===draggingTokenIdRef.current); if(!token)return; const pos=screenToMap(e.clientX,e.clientY); const newX=pos.x-dragOffsetRef.current.x; const newY=pos.y-dragOffsetRef.current.y; draggingTokenPosRef.current[token.id]={x:newX,y:newY}; if(tokenPreviewRef.current&&tokenOriginRef.current)setMeasure({start:tokenOriginRef.current,end:{x:newX,y:newY}}); const element=wrapperRef.current?.querySelector(`[data-token-id="${token.id}"]`) as HTMLElement|null;if(element){element.style.left=`${newX-token.size/2}px`;element.style.top=`${newY-token.size/2}px`;}
      return;
    }
    if (panningRef.current && currentTool === 'pan') {
      const next={x:e.clientX-panStartRef.current.x,y:e.clientY-panStartRef.current.y};liveTranslateRef.current=next;if(wrapperRef.current){wrapperRef.current.style.left=`${next.x}px`;wrapperRef.current.style.top=`${next.y}px`;}
    } else if (currentTool === 'measure' && measure.start) {
      const pos = screenToMap(e.clientX, e.clientY);
      setMeasure(prev => (prev.start ? { start: prev.start, end: pos } : prev));
    } else if ((currentTool === 'reveal' || currentTool === 'fog') && revealRect) {
      const pos = screenToMap(e.clientX, e.clientY);
      setRevealRect(prev => (prev ? { start: prev.start, current: pos } : null));
    } else if ((currentTool === 'wall' || currentTool === 'door') && wallDraft) {
      const pos=screenToMap(e.clientX,e.clientY); setWallDraft(prev=>prev?{...prev,current:pos}:null);
    } else if (currentTool==='pointer') {
      const pos=screenToMap(e.clientX,e.clientY); const pointer={...pos,user_id:user.id,username:user.username,updated_at:Date.now()};setLivePointer(pointer);if(Date.now()-pointerSentRef.current>80){pointerSentRef.current=Date.now();fetch(`/api/maps/${mapId}/pointer`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify(pos)});}
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    const currentTool = toolRef.current;
    if(e.button===2||rightPointerRef.current){rightPointerRef.current=false;return;}
    if (draggingTokenIdRef.current) {
      const token=tokens.find(item=>item.id===draggingTokenIdRef.current);draggingTokenIdRef.current=null;if(token){const pos=draggingTokenPosRef.current[token.id];if(pos){if(tokenPreviewRef.current&&tokenOriginRef.current){const origin=tokenOriginRef.current;setTokens(current=>current.map(item=>item.id===token.id?{...item,...origin}:item));const element=wrapperRef.current?.querySelector(`[data-token-id="${token.id}"]`) as HTMLElement|null;if(element){element.style.left=`${origin.x-token.size/2}px`;element.style.top=`${origin.y-token.size/2}px`;}}else{const grid=mapInfo.grid_size||1;const snapped=mapInfo.type==='dungeon'?{x:Math.floor(pos.x/grid)*grid+grid/2,y:Math.floor(pos.y/grid)*grid+grid/2}:pos;setTokens(current=>current.map(item=>item.id===token.id?{...item,...snapped}:item));fetch(`/api/tokens/${token.id}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify(snapped)});}delete draggingTokenPosRef.current[token.id];}}tokenPreviewRef.current=false;tokenOriginRef.current=null;
      return;
    }
    if (panningRef.current && currentTool === 'pan') {
      panningRef.current = false;
      setTranslate({...liveTranslateRef.current});
    } else if ((currentTool === 'reveal' || currentTool === 'fog') && revealRect) {
      // Finalize reveal rectangle and send to server
      const { start, current } = revealRect;
      const x = Math.min(start.x, current.x);
      const y = Math.min(start.y, current.y);
      const w = Math.abs(current.x - start.x);
      const h = Math.abs(current.y - start.y);
      setRevealRect(null);
      const shape = { type: 'rect', x, y, width: w, height: h };
      const fogMode = currentTool === 'fog' ? 'create' : 'reveal';
      fetch(`/api/maps/${mapId}/fog/${fogMode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ shape }),
      })
        .then(res => {
          if (!res.ok) return res.json().then(data => { throw new Error(data.message || 'Fog reveal failed'); });
          return res.json();
        })
        .then(record => {
          // Append new fog record locally
          setFog(prev => [...prev, record]);
        })
        .catch(err => console.error(err));
    } else if ((currentTool === 'wall' || currentTool === 'door') && wallDraft) {
      const body={x1:wallDraft.start.x,y1:wallDraft.start.y,x2:wallDraft.current.x,y2:wallDraft.current.y,type:currentTool,open:false}; setWallDraft(null);
      fetch(`/api/maps/${mapId}/walls`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify(body)}).then(r=>r.json()).then(created=>setWalls(current=>[...current,created]));
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    e.preventDefault();
    const { clientX, clientY } = e;
    const s = scale;
    const direction = e.deltaY > 0 ? 1 : -1;
    const factor = direction > 0 ? 0.9 : 1.1;
    const newScale = s * factor;
    if (newScale < 0.2 || newScale > 5) return;
    // Compute world position under cursor
    const rect = containerRef.current!.getBoundingClientRect();
    const offsetX = clientX - rect.left;
    const offsetY = clientY - rect.top;
    const worldX = (offsetX - translate.x) / s;
    const worldY = (offsetY - translate.y) / s;
    // Update scale
    setScale(newScale);
    // Adjust translation so that the point under the cursor remains stationary
    setTranslate({ x: offsetX - worldX * newScale, y: offsetY - worldY * newScale });
  };

  // Token event handlers
  const handleTokenMouseDown = (token: TokenData) => (e: React.MouseEvent<HTMLImageElement>) => {
    if(e.button===2)return;
    e.stopPropagation();
    setSelectedTokenId(token.id);
    if (toolRef.current !== 'token') return;
    if (user.role === 'player' && token.owner_id !== user.id) return;
    draggingTokenIdRef.current = token.id;
    tokenPreviewRef.current=e.ctrlKey; tokenOriginRef.current={x:token.x,y:token.y}; if(e.ctrlKey)setMeasure({start:{x:token.x,y:token.y},end:{x:token.x,y:token.y}});
    const pos=screenToMap(e.clientX,e.clientY);
    dragOffsetRef.current = { x: pos.x-token.x, y: pos.y-token.y };
  };

  const handleTokenMouseMove = (token: TokenData) => (e: React.MouseEvent<HTMLImageElement>) => {
    if (draggingTokenIdRef.current !== token.id) return;
    // Compute new token position in map coordinates
    const newX = (e.clientX - translate.x - dragOffsetRef.current.x) / scale;
    const newY = (e.clientY - translate.y - dragOffsetRef.current.y) / scale;
    // Store the new position in the ref
    draggingTokenPosRef.current[token.id] = { x: newX, y: newY };
    // Update the DOM element position directly to avoid re-render jank
    const elem = e.currentTarget as HTMLImageElement;
    // Compute pixel offsets for style
    const size = token.size;
    elem.style.left = `${newX - size / 2}px`;
    elem.style.top = `${newY - size / 2}px`;
  };

  const handleTokenMouseUp = (token: TokenData) => (e: React.MouseEvent<HTMLImageElement>) => {
    if (draggingTokenIdRef.current !== token.id) return;
    draggingTokenIdRef.current = null;
    // Commit the dragged token's position into state
    const pos = draggingTokenPosRef.current[token.id];
    if (pos) {
      const grid = mapInfo?.grid_size || 1;
      const snapped = mapInfo?.type === 'dungeon' ? { x: Math.floor(pos.x / grid) * grid + grid / 2, y: Math.floor(pos.y / grid) * grid + grid / 2 } : pos;
      setTokens(prev => prev.map(t => (t.id === token.id ? { ...t, x: snapped.x, y: snapped.y } : t)));
      // Persist to server
      fetch(`/api/tokens/${token.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ x: snapped.x, y: snapped.y }),
      }).catch(err => console.error(err));
      // Clear stored position
      delete draggingTokenPosRef.current[token.id];
    }
  };

  const handleQuickMonster = async () => {
    if (!mapInfo || (user.role !== 'dm' && user.role !== 'co_dm')) return;
    const name = prompt('Monster name?', 'Goblin'); if (!name) return;
    const hp = Number(prompt('Hit points?', '7')) || 1; const ac = Number(prompt('Armor Class?', '15')) || 10;
    const response = await fetch(`/api/maps/${mapId}/tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify({ name, x: mapInfo.grid_size / 2, y: mapInfo.grid_size / 2, size: mapInfo.grid_size, hp, ac, initiative: 0, notes: 'Quick monster token', conditions: [] }) });
    if (response.ok) { const created = await response.json(); setTokens(current => [...current, created]); }
  };
  const addMonsterPreset=async(preset:any)=>{if(!mapInfo)return;const response=await fetch(`/api/maps/${mapId}/tokens`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({name:preset.name,x:mapInfo.grid_size/2,y:mapInfo.grid_size/2,size:mapInfo.grid_size,hp:preset.hp,ac:preset.ac,initiative:0,conditions:[],statblock:preset,category:preset.category})});if(response.ok){const created=await response.json();setTokens(current=>[...current,created]);setSelectedTokenId(created.id);}};
  const setMonsterHp=async(token:TokenData,hp:number)=>{if(hp<=0){await fetch(`/api/tokens/${token.id}`,{method:'DELETE',headers:{Authorization:`Bearer ${user.token}`}});setTokens(current=>current.filter(item=>item.id!==token.id));setInitiative(current=>({...current,order:current.order.filter(id=>id!==token.id),current:Math.min(current.current,Math.max(0,current.order.length-2))}));if(selectedTokenId===token.id)setSelectedTokenId(null);return;}await fetch(`/api/tokens/${token.id}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({hp})});setTokens(current=>current.map(item=>item.id===token.id?{...item,hp}:item));};

  const suggestWalls = async () => {
    if (!mapInfo || !confirm('Generate reviewable wall suggestions from dark straight features? Existing walls are kept.')) return;
    const image = new Image(); image.crossOrigin = 'anonymous'; image.src = mapInfo?.image_url || `/api/maps/${mapId}/image`; await image.decode();
    const canvas=document.createElement('canvas'); canvas.width=mapInfo.width; canvas.height=mapInfo.height; const context=canvas.getContext('2d'); if(!context)return; context.drawImage(image,0,0,mapInfo.width,mapInfo.height);
    const grid=gridDraft; const candidates:any[]=[]; const darkness=(x:number,y:number,w:number,h:number)=>{const data=context.getImageData(Math.max(0,x),Math.max(0,y),Math.max(1,w),Math.max(1,h)).data;let sum=0;for(let i=0;i<data.length;i+=4)sum+=(data[i]+data[i+1]+data[i+2])/3;return sum/(data.length/4);};
    for(let y=grid;y<mapInfo.height;y+=grid)for(let x=0;x<mapInfo.width;x+=grid)if(darkness(x,y-2,Math.min(grid,mapInfo.width-x),4)<75)candidates.push({x1:x,y1:y,x2:Math.min(mapInfo.width,x+grid),y2:y,type:'wall'});
    for(let x=grid;x<mapInfo.width;x+=grid)for(let y=0;y<mapInfo.height;y+=grid)if(darkness(x-2,y,4,Math.min(grid,mapInfo.height-y))<75)candidates.push({x1:x,y1:y,x2:x,y2:Math.min(mapInfo.height,y+grid),type:'wall'});
    const selected=candidates.slice(0,250); const created:WallData[]=[]; for(const candidate of selected){const response=await fetch(`/api/maps/${mapId}/walls`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify(candidate)});if(response.ok)created.push(await response.json());} setWalls(current=>[...current,...created]); alert(`Added ${created.length} wall suggestions. Click a suggested wall to remove mistakes.`);
  };

  // DM helper to add tokens
  const handleAddToken = () => {
    if (user.role !== 'dm' && user.role !== 'co_dm') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const name = prompt('Token name?', file.name) || file.name;
      const sizeSquaresStr = prompt('Token size in squares (default 1)?', '1');
      let sizeSquares = 1;
      if (sizeSquaresStr) {
        const parsed = parseInt(sizeSquaresStr, 10);
        if (!isNaN(parsed) && parsed > 0) sizeSquares = parsed;
      }
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const dataUrl = ev.target?.result as string;
        if (!dataUrl) return;
        const pixelSize = (mapInfo?.grid_size || 50) * sizeSquares;
        const body = {
          name,
          x: 0,
          y: 0,
          size: pixelSize,
          rotation: 0,
          hp: null,
          ac: null,
          initiative: null,
          notes: '',
          conditions: [],
          imageData: dataUrl,
        };
        try {
          const res = await fetch(`/api/maps/${mapId}/tokens`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
            body: JSON.stringify(body),
          });
          if (!res.ok) {
            const data = await res.json();
            alert('Token upload failed: ' + (data.message || 'unknown error'));
            return;
          }
          const newToken: any = await res.json();
          setTokens(prev => [...prev, newToken]);
        } catch (err) {
          console.error(err);
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  // Navigate to world map
  const handleOpenWorld = async () => {
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/maps`, { headers: { Authorization: `Bearer ${user.token}` } });
      if (!res.ok) return;
      const list: any[] = await res.json();
      const world = list.find(m => m.type === 'world');
      if (!world) {
        alert('No world map exists for this campaign');
        return;
      }
      onOpenWorld(world.id);
    } catch (err) {
      console.error(err);
    }
  };

  // Selected token details update function
  const selectedToken = tokens.find(t => t.id === selectedTokenId) || null;
  const conditionOptions = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious', 'Concentrating'];
  const getConditions = (token: TokenData): string[] => {
    if (Array.isArray(token.conditions)) return token.conditions;
    try {
      const parsed = JSON.parse(token.conditions || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const setTokenConditions = (conditions: string[]) => updateTokenField('conditions', conditions);
  const updateTokenField = (field: string, value: any) => {
    if (!selectedToken) return;
    const body: any = {};
    body[field] = value;
    fetch(`/api/tokens/${selectedToken.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
      body: JSON.stringify(body),
    });
    setTokens(prev => prev.map(t => (t.id === selectedToken.id ? { ...t, [field]: value } : t)));
  };

  if (!mapInfo) {
    return <div style={{ padding: '1rem', color: '#fff' }}>{loadError || 'Loading map...'}</div>;
  }

  return (
    <div className="vtt-table" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(320px, 0.9fr)', gridTemplateRows: 'minmax(0, 1fr) 190px', gridTemplateAreas: '"map side" "hud side"', height: '100vh', gap: 6, padding: 6, boxSizing: 'border-box' }}>
      {/* Left: map viewport */}
      <div className="vtt-map-frame" style={{ gridArea: 'map', position: 'relative', overflow: 'hidden', borderRadius: 6, userSelect:'none', touchAction:'none', cursor:tool==='pan'?(panningRef.current?'grabbing':'grab'):'crosshair' }}
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onContextMenu={e=>e.preventDefault()}
        onDragStart={e=>e.preventDefault()}
        onWheel={handleWheel}
      >
        {(user.role === 'dm' || user.role === 'co_dm') && <button onClick={onBack} style={{ position: 'absolute', top: '0.5rem', left: '0.5rem', zIndex: 10 }}>Campaign</button>}
        <button onClick={onOpenLogs} style={{ position: 'absolute', top: '0.5rem', left: user.role === 'player' ? '0.5rem' : '6rem', zIndex: 10 }}>Logs</button>
        <div className="map-view-toggle" onMouseDown={e=>e.stopPropagation()}><button disabled={viewMode==='battle'} onClick={()=>setViewMode('battle')}>Battlemap</button><button disabled={viewMode==='world'||!worldMapInfo} onClick={()=>setViewMode('world')}>World Map</button></div>
        {viewMode==='world'&&<div className="map-alternate-view" onMouseDown={e=>e.stopPropagation()}>{worldMapInfo?<img src={worldMapInfo.image_url||`/api/maps/${worldMapInfo.id}/image`} alt={worldMapInfo.name} draggable={false}/>:<div className="no-battlemap"><strong>No world map</strong></div>}</div>}
        {viewMode==='battle'&&mapInfo.type==='world'&&<div className="map-alternate-view no-battlemap" onMouseDown={e=>e.stopPropagation()}><strong>No battlemap</strong></div>}
        {(user.role === 'dm' || user.role === 'co_dm') && <div style={{ position: 'absolute', top: 42, right: 8, zIndex: 12, background: 'rgba(25,29,38,.94)', padding: 8, borderRadius: 6, border: '1px solid #566070', display: 'grid', gap: 5, minWidth: 225 }}><strong>DM Map Controls</strong><label>Grid preview: {gridDraft}px = 5 ft<input type="range" min="10" max="200" value={gridDraft} onChange={e => setGridDraft(Number(e.target.value))} style={{ width: '100%' }} /></label><button onClick={async () => { const response = await fetch(`/api/maps/${mapId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify({ gridSize: gridDraft }) }); if (response.ok) setMapInfo(await response.json()); }}>Save Grid Scale</button>{mapInfo.type==='dungeon'&&<><button onClick={suggestWalls}>Auto-Suggest Walls</button><button onClick={async()=>{const response=await fetch(`/api/maps/${mapId}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({darkness:!mapInfo.darkness})});if(response.ok)setMapInfo(await response.json());}}>{mapInfo.darkness?'Disable Darkness':'Enable Darkness'}</button></>}<button onClick={() => fetch(`/api/campaigns/${campaignId}/active-map`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify({ mapId: mapInfo.type === 'world' ? null : mapId }) })}>{mapInfo.type === 'world' ? 'Show World Map to Players' : 'Publish This Map to Players'}</button>{mapInfo.type !== 'world' && <button onClick={() => fetch(`/api/campaigns/${campaignId}/active-map`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify({ mapId: null }) })} style={{ background: '#7a3030', color: '#fff' }}>Depublish — Return Players to World</button>}</div>}
        {(user.role === 'dm' || user.role === 'co_dm') && viewMode==='battle' && mapInfo.type!=='world' && <div className="dm-map-controls" onMouseDown={e=>e.stopPropagation()} onMouseMove={e=>e.stopPropagation()} onMouseUp={e=>e.stopPropagation()} style={{position:'absolute',top:42,right:8,zIndex:13,background:'rgba(25,29,38,.94)',padding:8,borderRadius:6,border:'1px solid #566070',display:'grid',gap:5,minWidth:225}}>
          <strong>DM Map Controls</strong>
          <label>Grid: {gridDraft}px = 5 ft<div style={{display:'flex',gap:6,alignItems:'center'}}><input type="range" min="5" max="300" value={gridDraft} onChange={e=>{setGridDraft(Number(e.target.value));setGridMessage('')}} style={{flex:1}}/><input aria-label="Grid size in pixels" type="number" min="5" max="500" value={gridDraft} onChange={e=>{setGridDraft(Math.max(5,Math.min(500,Number(e.target.value)||5)));setGridMessage('')}} style={{width:65}}/></div></label>
          <button onClick={async()=>{setGridMessage('Saving…');const response=await fetch(`/api/maps/${mapId}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({gridSize:gridDraft})});if(response.ok){setMapInfo(await response.json());setGridMessage('Grid saved')}else{const error=await response.json().catch(()=>({}));setGridMessage(error.message||'Grid could not be saved')}}}>{gridMessage==='Saving…'?'Saving…':'Save Grid Scale'}</button>
          {gridMessage&&gridMessage!=='Saving…'&&<small>{gridMessage}</small>}
          {mapInfo.type==='dungeon'&&<><button onClick={suggestWalls}>Auto-Suggest Walls</button><button onClick={async()=>{const response=await fetch(`/api/maps/${mapId}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({darkness:!mapInfo.darkness})});if(response.ok)setMapInfo(await response.json())}}>{mapInfo.darkness?'Disable Darkness':'Enable Darkness'}</button></>}
          <button onClick={()=>fetch(`/api/campaigns/${campaignId}/active-map`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({mapId})})}>Publish This Map to Players</button>
          <button onClick={()=>fetch(`/api/campaigns/${campaignId}/active-map`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({mapId:null})})} style={{background:'#7a3030',color:'#fff'}}>Depublish Battlemap</button>
        </div>}
        {/* Map wrapper: translates and scales the map and overlay elements */}
        <div
          ref={wrapperRef}
          style={{
            position: 'absolute',
            left: translate.x,
            top: translate.y,
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
            width: mapInfo.width,
            height: mapInfo.height,
          }}
        >
          {/* Map image */}
          <img
            src={mapInfo.image_url || `/api/maps/${mapInfo.id}/image`}
            alt={mapInfo.name}
            draggable={false}
            onLoad={handleMapImageLoad}
            onError={() => setLoadError('The map image could not be loaded')}
            style={{ width: mapInfo.width, height: mapInfo.height, display: 'block', userSelect:'none', WebkitUserDrag:'none', pointerEvents:'none' } as React.CSSProperties}
          />
          {/* Grid overlay aligned to the map's configured grid size. */}
          {mapInfo.type !== 'world' && mapInfo.grid_size > 0 && (
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                backgroundImage: 'linear-gradient(to right, rgba(255,255,255,0.24) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.24) 1px, transparent 1px)',
                backgroundSize: `${user.role === 'dm' || user.role === 'co_dm' ? gridDraft : mapInfo.grid_size}px ${user.role === 'dm' || user.role === 'co_dm' ? gridDraft : mapInfo.grid_size}px`,
              }}
            />
          )}
          {/* Fog canvas: opaque for players, translucent indicator for DMs. */}
          <canvas ref={fogCanvasRef} style={{ position: 'absolute', top: 0, left: 0, zIndex: 5, pointerEvents: 'none' }} />
          {/* Measurement SVG overlay */}
          <svg ref={measureSvgRef} style={{ position: 'absolute', top: 0, left: 0, width: mapInfo.width, height: mapInfo.height, pointerEvents: 'none' }} />
          <svg style={{position:'absolute',inset:0,width:mapInfo.width,height:mapInfo.height,zIndex:7,opacity:user.role==='dm'||user.role==='co_dm'?1:0,pointerEvents:'none'}}>{walls.map(wall=><line key={wall.id} x1={wall.x1} y1={wall.y1} x2={wall.x2} y2={wall.y2} stroke={wall.type==='door'?(wall.open?'#66ff99':'#ffb74d'):'#ef5350'} strokeWidth={Math.max(3,mapInfo.grid_size/14)} strokeDasharray={wall.type==='door'?'8 5':undefined} style={{pointerEvents:'stroke'}} onClick={async e=>{e.stopPropagation();if(wall.type==='door'){const response=await fetch(`/api/walls/${wall.id}`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify({open:!wall.open})});if(response.ok){const changed=await response.json();setWalls(current=>current.map(item=>item.id===wall.id?changed:item));}}else if(confirm('Delete this wall?')){await fetch(`/api/walls/${wall.id}`,{method:'DELETE',headers:{Authorization:`Bearer ${user.token}`}});setWalls(current=>current.filter(item=>item.id!==wall.id));}}}/>) }{wallDraft&&<line x1={wallDraft.start.x} y1={wallDraft.start.y} x2={wallDraft.current.x} y2={wallDraft.current.y} stroke={tool==='door'?'#ffb74d':'#ef5350'} strokeWidth="4"/>}</svg>
          {livePointer&&<div style={{position:'absolute',left:livePointer.x-9,top:livePointer.y-9,zIndex:9,pointerEvents:'none'}}><div style={{width:18,height:18,border:'3px solid #00e5ff',borderRadius:'50%',boxShadow:'0 0 12px #00e5ff'}}/><span style={{position:'absolute',left:22,top:-3,whiteSpace:'nowrap',background:'#003b46',padding:'2px 5px',borderRadius:4,fontSize:11}}>{livePointer.username}</span></div>}
          {/* Temporary reveal rectangle (DM only) */}
          {revealRect && (user.role === 'dm' || user.role === 'co_dm') && (
            <div
              style={{
                position: 'absolute',
                left: Math.min(revealRect.start.x, revealRect.current.x),
                top: Math.min(revealRect.start.y, revealRect.current.y),
                width: Math.abs(revealRect.current.x - revealRect.start.x),
                height: Math.abs(revealRect.current.y - revealRect.start.y),
                background: tool === 'fog' ? 'rgba(80,80,80,0.55)' : 'rgba(0,255,0,0.2)',
                border: tool === 'fog' ? '1px solid #ddd' : '1px solid #0f0',
                pointerEvents: 'none',
                zIndex: 6,
              }}
            />
          )}
          {/* Tokens */}
          {tokens.map(token => {
            // Determine if token is visible to player
            if (user.role === 'player' && token.visible === 0 && token.owner_id !== user.id) {
              return null;
            }
            const size = token.size;
            const tokenConditions = getConditions(token);
            const category=token.category||token.statblock?.category||'Creature'; const categoryStyle:Record<string,{icon:string;color:string}>={Undead:{icon:'☠',color:'#65566f'},Beast:{icon:'▲',color:'#3f704d'},Humanoid:{icon:'♟',color:'#416788'},Dragon:{icon:'✦',color:'#8f2525'},Fiend:{icon:'♦',color:'#762e35'},Construct:{icon:'⚙',color:'#67717a'},Elemental:{icon:'◈',color:'#a54c2c'},Fey:{icon:'❈',color:'#75549a'},Aberration:{icon:'◉',color:'#684c7e'},Giant:{icon:'▲',color:'#76523b'},Monstrosity:{icon:'✹',color:'#735c32'},Ooze:{icon:'●',color:'#648047'},Plant:{icon:'❧',color:'#477044'},Celestial:{icon:'☀',color:'#b38b35'},Creature:{icon:'◆',color:'#8c4f3d'}};const marker=categoryStyle[category]||categoryStyle.Creature;
            return (
              <div
                key={token.id}
                data-token-id={token.id}
                style={{
                  position: 'absolute',
                  left: token.x - size / 2,
                  top: token.y - size / 2,
                  width: size,
                  height: size,
                  cursor: 'pointer',
                  userSelect: 'none',
                  borderRadius: '50%',
                  boxSizing: 'border-box',
                  border: tokenConditions.length ? '3px solid #ffb300' : '2px solid rgba(255,255,255,0.7)',
                  background: '#5c6bc0',
                  overflow: 'visible',
                }}
                onMouseDown={handleTokenMouseDown(token) as any}
                title={tokenConditions.length ? `${token.name}: ${tokenConditions.join(', ')}` : token.name}
              >
                {token.image ? (
                  <img src={token.image_url || `/api/uploads/${token.image}`} alt={token.name} draggable={false} style={{ width: '100%', height: '100%', borderRadius: '50%', display: 'block' }} />
                ) : (
                  <span style={{ display: 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', color: '#fff', background:marker.color, borderRadius:'50%', fontWeight: 700, fontSize: Math.max(14, size * 0.42) }} title={category}>{marker.icon}</span>
                )}
                {tokenConditions.length > 0 && <span style={{ position: 'absolute', right: -6, top: -8, minWidth: 18, height: 18, padding: '0 3px', borderRadius: 9, background: '#ffb300', color: '#111', fontSize: 11, fontWeight: 700, textAlign: 'center', lineHeight: '18px' }}>{tokenConditions.length}</span>}
                <span className="token-label">{token.name}{token.owner_id && token.owner_username && <small>{token.owner_username}</small>}</span>
              </div>
            );
          })}
        </div>
        {/* Panning controls */}
        <div
          style={{
            position: 'absolute',
            bottom: '3.5rem',
            left: '0.5rem',
            zIndex: 10,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '0.1rem',
          }}
        >
          <button onClick={() => panBy(0, -(mapInfo.grid_size * 5))} style={{ width: '1.5rem', height: '1.5rem' }}>↑</button>
          <div style={{ display: 'flex', gap: '0.1rem' }}>
            <button onClick={() => panBy(-(mapInfo.grid_size * 5), 0)} style={{ width: '1.5rem', height: '1.5rem' }}>←</button>
            <button onClick={() => panBy(mapInfo.grid_size * 5, 0)} style={{ width: '1.5rem', height: '1.5rem' }}>→</button>
          </div>
          <button onClick={() => panBy(0, mapInfo.grid_size * 5)} style={{ width: '1.5rem', height: '1.5rem' }}>↓</button>
        </div>
        {/* Tool palette */}
        {(user.role === 'dm' || user.role === 'co_dm') && (
          <div
            style={{
              position: 'absolute',
              bottom: '1rem',
              left: '50%',
              transform: 'translateX(-50%)',
              background: '#2a2a2a',
              padding: '0.5rem 1rem',
              borderRadius: '0.5rem',
              display: 'flex',
              gap: '0.5rem',
              zIndex: 10,
            }}
          >
            <button onClick={() => setTool('pan')} style={{ background: tool === 'pan' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Pan Map</button><button onClick={() => setTool('token')} style={{ background: tool === 'token' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Move Token</button>
            <button onClick={() => setTool('fog')} style={{ background: tool === 'fog' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Create Fog</button>
            <button onClick={() => setTool('reveal')} style={{ background: tool === 'reveal' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Reveal Fog</button>
            <button onClick={() => setTool('measure')} style={{ background: tool === 'measure' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Measure</button>
            <button onClick={() => setTool('wall')} style={{ background: tool === 'wall' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Draw Wall</button><button onClick={() => setTool('door')} style={{ background: tool === 'door' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Draw Door</button>
            {tool === 'measure' && measure.start && (
              <button onClick={() => setMeasure({ start: null, end: null })} style={{ background: '#d32f2f', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Clear</button>
            )}
          </div>
        )}
        {user.role === 'player' && (
          <div
            style={{
              position: 'absolute',
              bottom: '1rem',
              left: '50%',
              transform: 'translateX(-50%)',
              background: '#2a2a2a',
              padding: '0.5rem 1rem',
              borderRadius: '0.5rem',
              display: 'flex',
              gap: '0.5rem',
              zIndex: 10,
            }}
          >
            <button onClick={() => setTool('pan')} style={{ background: tool === 'pan' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Pan Map</button><button onClick={() => setTool('token')} style={{ background: tool === 'token' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Move My Token</button>
            <button onClick={() => setTool('measure')} style={{ background: tool === 'measure' ? '#3f51b5' : '#555', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Measure</button>
            {tool === 'measure' && measure.start && (
              <button onClick={() => setMeasure({ start: null, end: null })} style={{ background: '#d32f2f', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Clear</button>
            )}
          </div>
        )}
      </div>
      <div className="vtt-hud" style={{ gridArea: 'hud', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, minWidth: 0 }}>
        {(user.role==='dm'||user.role==='co_dm')?<section style={{border:'1px solid #444',borderRadius:6,padding:'0.65rem',overflowY:'auto'}}><h3 style={{margin:'0 0 5px'}}>Monster HP Tracker</h3>{tokens.filter(token=>!token.owner_id).map(token=><div key={token.id} onClick={()=>setSelectedTokenId(token.id)} style={{display:'grid',gridTemplateColumns:'1fr auto',gap:5,alignItems:'center',background:'#292e39',padding:5,marginBottom:4,borderRadius:4,cursor:'pointer'}}><span><strong>{token.name}</strong><br/><small>AC {token.ac??'—'}</small></span><span><button onClick={e=>{e.stopPropagation();setMonsterHp(token,(token.hp||0)-1)}}>−</button> <strong>{token.hp??0} HP</strong> <button onClick={e=>{e.stopPropagation();setMonsterHp(token,(token.hp||0)+1)}}>+</button></span></div>)}</section>:<section style={{ border: '1px solid #444', borderRadius: 6, padding: '0.65rem', overflowY: 'auto' }}><h3 style={{ margin: '0 0 0.4rem' }}>Weapons / Attacks</h3>{character?.weapons.length ? character.weapons.map((weapon, index) => { const damage = weaponDamage(weapon.damage); return <div key={index} style={{ padding: '0.35rem', marginBottom: 4, background: '#292e39', borderRadius: 4 }}><strong>{weapon.name || 'Unnamed weapon'}</strong><div style={{ display: 'flex', gap: 4, marginTop: 3 }}><button onClick={() => queueRoll(`${weapon.name} attack`, 20, weaponAttackModifier(weapon.attack))}>Attack d20 {weapon.attack || '+0'}</button><button disabled={!damage} onClick={() => damage && queueRoll(`${weapon.name} damage`, damage.sides, damage.modifier, damage.count)}>Damage {weapon.damage || '-'}</button></div></div>; }) : <small style={{ color: '#999' }}>Add weapons in the character sheet.</small>}</section>}
        <DiceTray request={rollRequest} onResult={result => fetch('/api/roll-logs', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify(result) })} />
        <section style={{ border: '1px solid #444', borderRadius: 6, padding: '0.65rem', overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>Initiative</h3><span>Round {initiative.round}</span></div>
          {initiative.order.map((id, index) => { const tok = tokens.find(t => t.id === id); return tok ? <div key={id} style={{ marginTop: 5, padding: '0.4rem', borderRadius: 5, border: index === initiative.current ? '2px solid #ffd54f' : '1px solid #444', background: index === initiative.current ? '#554a20' : '#292e39', fontWeight: index === initiative.current ? 700 : 400 }}>{index + 1}. {tok.name}</div> : null; })}
          {(user.role === 'dm' || user.role === 'co_dm') && <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}><button onClick={handleAddToken}>Upload Token</button><button onClick={handleQuickMonster}>Quick Monster</button><button onClick={() => { const state = { ...initiative }; if (!state.order.length) return; const next = (state.current + 1) % state.order.length; state.current = next; if (next === 0) state.round += 1; setInitiative(state); fetch(`/api/maps/${mapId}/initiative`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify(state) }); }}>Next Turn</button></div>}
        </section>
      </div>
      <div className="vtt-side" style={{ gridArea: 'side', display: 'grid', gridTemplateRows: 'minmax(0, 1.35fr) minmax(220px, 0.65fr)', gap: 6, minHeight: 0 }}>
        <div className={(user.role==='dm'||user.role==='co_dm')?'folio':''} style={{ border: '1px solid #444', borderRadius: 6, overflowY: 'auto',padding:(user.role==='dm'||user.role==='co_dm')?10:0 }}>{(user.role==='dm'||user.role==='co_dm')?<><h3 style={{marginTop:0}}>Open-Rules Bestiary</h3><div style={{display:'flex',gap:4,flexWrap:'wrap'}}>{Array.from(new Set(monsterPresets.map(p=>p.category))).sort().map(category=><button key={category} onClick={()=>setMonsterCategory(category)} disabled={monsterCategory===category}>{category}</button>)}</div><div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:5,marginTop:7}}>{monsterPresets.filter(p=>p.category===monsterCategory).map(p=><button key={p.name} onClick={()=>addMonsterPreset(p)} style={{textAlign:'left',padding:7}}><strong>{p.name}</strong><br/><small>HP {p.hp} · AC {p.ac}<br/>{p.attack_name} {p.damage}</small></button>)}</div>{selectedToken&&!selectedToken.owner_id&&(()=>{const stat=selectedToken.statblock||{};const damage=weaponDamage(stat.damage||'');return <section style={{marginTop:10,background:'#eadab7',color:'#2c2119',padding:8,borderRadius:6,border:'1px solid #9d7b3e'}}><h3 style={{margin:'0 0 5px'}}>{selectedToken.name}</h3><p style={{margin:3}}>HP <strong>{selectedToken.hp}</strong> · AC <strong>{selectedToken.ac}</strong> · Speed <strong>{stat.speed||30} ft</strong></p><p style={{margin:3}}><strong>{stat.attack_name||'Attack'}</strong> · +{stat.attack_bonus||0} · {stat.damage||'—'}</p><button onClick={()=>queueRoll(`${selectedToken.name} ${stat.attack_name||'attack'}`,20,stat.attack_bonus||0)}>Attack</button>{damage&&<button onClick={()=>queueRoll(`${selectedToken.name} damage`,damage.sides,damage.modifier,damage.count)}>Damage</button>}</section>})()}</>:<CharacterPanel user={user} onChange={setCharacter} onRoll={queueRoll} onCast={castSpell} externalCharacter={character} />}</div>
        <div style={{ border: '1px solid #444', borderRadius: 6, overflow: 'hidden' }}><SpellSearch character={character} onRoll={queueRoll} onCast={castSpell} onLearn={spell => { if (!character || character.known_spells.includes(spell.name)) return; persistCharacter({ ...character, known_spells: [...character.known_spells, spell.name] }); }} /></div>
      </div>
      {/* Legacy inspector retained while its remaining controls are migrated. */}
      <div style={{ display: 'none' }}>
        {/* DM-only button to add tokens */}
        {(user.role === 'dm' || user.role === 'co_dm') && (
          <button onClick={handleAddToken} style={{ marginBottom: '0.5rem', width: '100%', background: '#3f51b5', color: '#fff', border: 'none', padding: '0.5rem 0.75rem', borderRadius: '0.25rem' }}>Add Token</button>
        )}
        <h3>Combat Tracker</h3>
        <p>Round: {initiative.round}</p>
        <ol>
          {initiative.order.map((id, index) => {
            const tok = tokens.find(t => t.id === id);
            return tok ? (
              <li key={id} style={{ fontWeight: index === initiative.current ? 'bold' : 'normal' }}>{tok.name}</li>
            ) : null;
          })}
        </ol>
        {(user.role === 'dm' || user.role === 'co_dm') && (
          <button
            onClick={() => {
              const state = { ...initiative };
              if (state.order.length === 0) return;
              const next = (state.current + 1) % state.order.length;
              state.current = next;
              if (next === 0) state.round += 1;
              setInitiative(state);
              fetch(`/api/maps/${mapId}/initiative`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
                body: JSON.stringify(state),
              }).catch(err => console.error(err));
            }}
            style={{ marginTop: '0.5rem' }}
          >
            Next Turn
          </button>
        )}
        {selectedToken && (
          <div style={{ marginTop: '1rem' }}>
            <h4>Selected: {selectedToken.name}</h4>
            <label>
              HP:
              <input
                type="number"
                value={selectedToken.hp || 0}
                onChange={e => updateTokenField('hp', parseInt(e.target.value, 10))}
                style={{ width: '80px' }}
              />
            </label>
            <br />
            <label>
              AC:
              <input
                type="number"
                value={selectedToken.ac || 0}
                onChange={e => updateTokenField('ac', parseInt(e.target.value, 10))}
                style={{ width: '80px' }}
              />
            </label>
            <br />
            <label>
              Initiative:
              <input
                type="number"
                value={selectedToken.initiative || 0}
                onChange={e => updateTokenField('initiative', parseInt(e.target.value, 10))}
                style={{ width: '80px' }}
              />
            </label>
            <br />
            <label>
              Notes:
              <textarea
                value={selectedToken.notes || ''}
                onChange={e => updateTokenField('notes', e.target.value)}
                style={{ width: '100%', height: '60px' }}
              />
            </label>
            <div style={{ marginTop: '0.75rem' }}>
              <strong>Conditions</strong>
              <select
                value=""
                onChange={e => {
                  const value = e.target.value;
                  if (!value) return;
                  const current = getConditions(selectedToken);
                  if (!current.includes(value)) setTokenConditions([...current, value]);
                }}
                style={{ width: '100%', marginTop: '0.35rem' }}
              >
                <option value="">Add condition…</option>
                {conditionOptions.filter(c => !getConditions(selectedToken).includes(c)).map(condition => <option key={condition} value={condition}>{condition}</option>)}
              </select>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.5rem' }}>
                {getConditions(selectedToken).map(condition => (
                  <button key={condition} title={`Remove ${condition}`} onClick={() => setTokenConditions(getConditions(selectedToken).filter(c => c !== condition))} style={{ background: '#6d4c41', color: '#fff', border: 0, borderRadius: 12, padding: '0.2rem 0.5rem' }}>{condition} ×</button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default MapView;
