import React, { useEffect, useRef, useState } from "react";
import { User } from "../App";
import CharacterPanel, { CharacterData } from "./CharacterPanel";
import SpellSearch from "./SpellSearch";
import { Spell } from "../spellCatalog";
import DiceTray, { Personalisation, RollRequest, RollResult } from "./DiceTray";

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
  display_url?: string | null;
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
  locked?: boolean;
  layer?: "prop" | "token" | "effect" | "note";
  vision_range?: number;
  statblock?: {
    attack_name?: string;
    attack_bonus?: number;
    damage?: string;
    speed?: number;
    category?: string;
    initiative_bonus?: number;
  } | null;
  category?: string;
  owner_username?: string | null;
}
interface WallData {
  id: number;
  map_id: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  type: "wall" | "door";
  open: boolean;
}
interface SpawnPoint {
  id: number;
  map_id: number;
  x: number;
  y: number;
  label: string;
  token_id: number | null;
  assigned_user_id: number | null;
}
interface FeatCatalogItem {
  id: string;
  name: string;
  category: string;
  description: string;
  abilityChoices?: string[];
  playerChoices?: string;
  effects?: Record<string, unknown>;
}
interface PointerData {
  x: number;
  y: number;
  user_id: number;
  username: string;
  colour?: string;
  updated_at: number;
}
interface InteriorRegion {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
const POINTER_COLOURS = [
  "#00e5ff",
  "#ff4f81",
  "#7cff6b",
  "#ffd54f",
  "#b388ff",
  "#ff8a3d",
  "#52a7ff",
  "#ff6ef1",
];
const pointerColour = (pointer: PointerData) =>
  pointer.colour ||
  POINTER_COLOURS[
    Math.abs(Number(pointer.user_id) || 0) % POINTER_COLOURS.length
  ];
const buildInteriorBoundary = (
  regions: InteriorRegion[],
  mapId: number,
): WallData[] => {
  const xs = Array.from(
      new Set(regions.flatMap((region) => [region.x1, region.x2])),
    ).sort((a, b) => a - b),
    ys = Array.from(
      new Set(regions.flatMap((region) => [region.y1, region.y2])),
    ).sort((a, b) => a - b);
  const occupied = ys.slice(0, -1).map((_, row) =>
    xs.slice(0, -1).map((_, column) => {
      const x = (xs[column] + xs[column + 1]) / 2,
        y = (ys[row] + ys[row + 1]) / 2;
      return regions.some(
        (region) =>
          x >= region.x1 && x <= region.x2 && y >= region.y1 && y <= region.y2,
      );
    }),
  );
  const raw: {
    orientation: "h" | "v";
    coordinate: number;
    start: number;
    end: number;
  }[] = [];
  occupied.forEach((row, y) =>
    row.forEach((filled, x) => {
      if (!filled) return;
      if (y === 0 || !occupied[y - 1][x])
        raw.push({
          orientation: "h",
          coordinate: ys[y],
          start: xs[x],
          end: xs[x + 1],
        });
      if (y === occupied.length - 1 || !occupied[y + 1][x])
        raw.push({
          orientation: "h",
          coordinate: ys[y + 1],
          start: xs[x],
          end: xs[x + 1],
        });
      if (x === 0 || !occupied[y][x - 1])
        raw.push({
          orientation: "v",
          coordinate: xs[x],
          start: ys[y],
          end: ys[y + 1],
        });
      if (x === row.length - 1 || !occupied[y][x + 1])
        raw.push({
          orientation: "v",
          coordinate: xs[x + 1],
          start: ys[y],
          end: ys[y + 1],
        });
    }),
  );
  raw.sort(
    (a, b) =>
      a.orientation.localeCompare(b.orientation) ||
      a.coordinate - b.coordinate ||
      a.start - b.start,
  );
  const merged: typeof raw = [];
  raw.forEach((edge) => {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.orientation === edge.orientation &&
      previous.coordinate === edge.coordinate &&
      Math.abs(previous.end - edge.start) < 0.01
    )
      previous.end = edge.end;
    else merged.push({ ...edge });
  });
  return merged.map((edge, index) =>
    edge.orientation === "h"
      ? {
          id: -(index + 1),
          map_id: mapId,
          x1: edge.start,
          y1: edge.coordinate,
          x2: edge.end,
          y2: edge.coordinate,
          type: "wall",
          open: false,
        }
      : {
          id: -(index + 1),
          map_id: mapId,
          x1: edge.coordinate,
          y1: edge.start,
          x2: edge.coordinate,
          y2: edge.end,
          type: "wall",
          open: false,
        },
  );
};
interface MapNote {
  id: number;
  map_id: number;
  user_id: number;
  username: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  updated_at: number;
}
interface MapEntry {
  id: number;
  map_id: number;
  destination_map_id: number;
  name: string;
  description: string;
  x: number;
  y: number;
  visibility: "hidden" | "discovered" | "visible";
  icon: string;
  destination?: MapInfo;
}
const MAP_ASSETS = [
  { name: "Wooden Door", icon: "🚪", category: "Prop", layer: "prop" as const },
  {
    name: "Treasure Chest",
    icon: "🧰",
    category: "Prop",
    layer: "prop" as const,
  },
  { name: "Barrel", icon: "🛢️", category: "Prop", layer: "prop" as const },
  { name: "Crates", icon: "📦", category: "Prop", layer: "prop" as const },
  { name: "Tree", icon: "🌳", category: "Prop", layer: "prop" as const },
  { name: "Rock", icon: "🪨", category: "Prop", layer: "prop" as const },
  {
    name: "Campfire",
    icon: "🔥",
    category: "Effect",
    layer: "effect" as const,
  },
  { name: "Smoke", icon: "🌫️", category: "Effect", layer: "effect" as const },
  { name: "Web", icon: "🕸️", category: "Effect", layer: "effect" as const },
  { name: "Magic", icon: "✨", category: "Effect", layer: "effect" as const },
  { name: "Danger", icon: "⚠️", category: "Effect", layer: "effect" as const },
  {
    name: "Difficult Terrain",
    icon: "▧",
    category: "Effect",
    layer: "effect" as const,
  },
];

interface FogShape {
  id: number;
  map_id: number;
  shape: string; // JSON string
  mode?: "create" | "reveal";
  source?: string;
}

interface InitiativeState {
  order: number[];
  scores: Record<number, number>;
  current: number;
  round: number;
}

const MapView: React.FC<Props> = ({
  user,
  campaignId,
  mapId,
  onBack,
  onOpenWorld,
  onOpenLogs,
  onPublishedMap,
}) => {
  // Refs to DOM elements
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const visionMaskRef = useRef<ImageData | null>(null);
  const measureSvgRef = useRef<SVGSVGElement | null>(null);

  // Data state
  const [mapInfo, setMapInfo] = useState<MapInfo | null>(null);
  const [tokens, setTokens] = useState<TokenData[]>([]);
  const [fog, setFog] = useState<FogShape[]>([]);
  const [walls, setWalls] = useState<WallData[]>([]);
  const [autoWallPreview, setAutoWallPreview] = useState<WallData[]>([]);
  const [wallPreviewMode, setWallPreviewMode] = useState<"auto" | "interior">(
    "auto",
  );
  const [interiorRegions, setInteriorRegions] = useState<InteriorRegion[]>([]);
  const [spawnPoints, setSpawnPoints] = useState<SpawnPoint[]>([]);
  const [livePointers, setLivePointers] = useState<Record<number, PointerData>>(
    {},
  );
  const [mapNotes, setMapNotes] = useState<MapNote[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null);
  const [monsterPresets, setMonsterPresets] = useState<any[]>([]);
  const [monsterPresetError, setMonsterPresetError] = useState('');
  const [monsterCategory, setMonsterCategory] = useState("Undead");
  const [initiative, setInitiative] = useState<InitiativeState>({
    order: [],
    scores: {},
    current: 0,
    round: 1,
  });
  const [selectedTokenId, setSelectedTokenId] = useState<number | null>(null);
  const [contextTokenId, setContextTokenId] = useState<number | null>(null);
  const [assetDockOpen, setAssetDockOpen] = useState(false);
  const [dmToolsOpen, setDmToolsOpen] = useState(true);
  const [pointerTrail, setPointerTrail] = useState<
    Array<PointerData & { id: number }>
  >([]);
  const [fogPreview, setFogPreview] = useState(false);
  const [visionMaskVersion, setVisionMaskVersion] = useState(0);
  const [monsterSearch, setMonsterSearch] = useState("");
  const [playerLevels, setPlayerLevels] = useState<
    Array<{
      id: number;
      username: string;
      level: number;
      character_class: string;
      level_grants: number;
      subclass_change_grants: number;
      subclasses: Record<string, string>;
      feats: string[];
    }>
  >([]);
  const [featCatalog, setFeatCatalog] = useState<FeatCatalogItem[]>([]);
  const [featGrantTarget, setFeatGrantTarget] = useState<{
    id: number;
    username: string;
    feats: string[];
  } | null>(null);
  const [featSearch, setFeatSearch] = useState("");
  const [selectedFeatId, setSelectedFeatId] = useState("");
  const [featGrantBusy, setFeatGrantBusy] = useState(false);
  const [connectedPlayers, setConnectedPlayers] = useState<
    Array<{ id: number; username: string; role: string; last_seen: number }>
  >([]);
  const [levelPanelOpen, setLevelPanelOpen] = useState(false);
  const [loadError, setLoadError] = useState<string>("");
  const [character, setCharacter] = useState<CharacterData | null>(null);
  const [rollRequest, setRollRequest] = useState<RollRequest | null>(null);
  const [personalisation, setPersonalisation] = useState<Personalisation>({
    dice_colour: "#d5a94e",
    tray_colour: "#4c1d20",
    pointer_colour: "#00e5ff",
  });
  useEffect(() => {
    fetch("/api/personalisation", {
      headers: { Authorization: `Bearer ${user.token}` },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => value && setPersonalisation(value))
      .catch(() => {});
  }, [user.token]);
  const pendingInitiativeRef = useRef<number | null>(null);
  const queueRoll = (label: string, sides: number, modifier = 0, count = 1) => {
    if (label === "Initiative")
      pendingInitiativeRef.current =
        tokens.find((token) => token.owner_id === user.id)?.id || null;
    setRollRequest({
      id: Date.now() + Math.random(),
      label,
      sides,
      modifier,
      count,
    });
  };
  const queueInitiative = (token: TokenData | undefined, modifier: number) => {
    if (!token) return;
    pendingInitiativeRef.current = token.id;
    queueRoll(token.name + " initiative", 20, modifier);
  };
  const handleRollResult = async (result: RollResult) => {
    fetch("/api/roll-logs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(result),
    });
    const tokenId = pendingInitiativeRef.current;
    if (tokenId === null) return;
    pendingInitiativeRef.current = null;
    const response = await fetch(`/api/maps/${mapId}/initiative/roll`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ token_id: tokenId, total: result.total }),
    });
    if (response.ok) setInitiative(await response.json());
  };
  const persistCharacter = (next: CharacterData) => {
    setCharacter(next);
    fetch(`/api/characters/${user.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(next),
    });
  };
  const castSpell = async (spell: Spell, rollAttack = false, subclassClass?:string) => {
    if (!character) return;
    if(subclassClass){
      try{
        const grant=character.subclass_effects?.[subclassClass]?.spells.find((s:any)=>s.name===spell.name);
        const response=await fetch('/api/characters/'+user.id+'/subclass-cast',{method:'POST',headers:{Authorization:'Bearer '+user.token,'Content-Type':'application/json'},body:JSON.stringify({class_name:subclassClass,spell:spell.name,use_free:!!(grant?.free_resource&&character.resources?.[grant.free_resource]?.current)})});
        const body=await response.json();if(!response.ok)throw Error(body.message);
        setCharacter(body.character);if(rollAttack)queueRoll(spell.name+' spell attack',20,body.cast.attack_bonus);
      }catch(error){alert(error instanceof Error?error.message:'Spell casting failed')}
      return;
    }
    if (character.feat_spells?.[spell.name]) {
      const choice =
        character.feat_choices?.[character.feat_spells[spell.name].feat];
      const resource =
        choice &&
        character.resources?.["magic_initiate_" + choice.list.toLowerCase()];
      try {
        const response = await fetch(
          "/api/characters/" + user.id + "/feat-cast",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + user.token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              spell: spell.name,
              use_slot: spell.level > 0 && !resource?.current,
            }),
          },
        );
        const body = await response.json();
        if (!response.ok) throw Error(body.message);
        setCharacter(body.character);
        if (rollAttack)
          queueRoll(spell.name + " spell attack", 20, body.cast.attack_bonus);
      } catch (error) {
        alert(error instanceof Error ? error.message : "Spell casting failed");
      }
      return;
    }
    if (spell.level > 0) {
      const key = String(spell.level);
      const slot = character.spell_slots[key] || { max: 0, remaining: 0 };
      if (slot.remaining < 1) return;
      persistCharacter({
        ...character,
        spell_slots: {
          ...character.spell_slots,
          [key]: { ...slot, remaining: slot.remaining - 1 },
        },
      });
    }
    if (rollAttack)
      queueRoll(`${spell.name} spell attack`, 20, character.spell_attack_bonus);
  };
  const weaponAttackModifier = (value: string) =>
    Number((String(value || "").match(/[+-]?\d+/) || ["0"])[0]);
  const weaponDamage = (value: string) => {
    const match = String(value || "").match(
      /(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?/i,
    );
    if (!match) return null;
    return {
      count: Number(match[1]),
      sides: Number(match[2]),
      modifier: match[4] ? Number(match[4]) * (match[3] === "-" ? -1 : 1) : 0,
    };
  };
  const [tool, setTool] = useState<
    | "pan"
    | "token"
    | "pointer"
    | "text"
    | "entry"
    | "fog"
    | "reveal"
    | "measure"
    | "interior"
    | "door"
    | "spawn"
  >("pan");
  // Transformation state for panning/zooming
  const [translate, setTranslate] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const liveTranslateRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [scale, setScale] = useState<number>(1);
  const [gridDraft, setGridDraft] = useState<number>(50);
  const [gridMessage, setGridMessage] = useState<string>("");
  const [viewMode, setViewMode] = useState<"battle" | "world" | "city">(
    "battle",
  );
  const [worldMapInfo, setWorldMapInfo] = useState<MapInfo | null>(null);
  const [cityMaps, setCityMaps] = useState<MapInfo[]>([]);
  const [cityMapInfo, setCityMapInfo] = useState<MapInfo | null>(null);
  const [campaignMaps, setCampaignMaps] = useState<MapInfo[]>([]);
  const [mapEntries, setMapEntries] = useState<MapEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<MapEntry | null>(null);
  const [entryDraft, setEntryDraft] = useState<{
    x: number;
    y: number;
    name: string;
    description: string;
    destination_map_id: number;
    visibility: "hidden" | "discovered" | "visible";
  } | null>(null);
  const [minimumScale, setMinimumScale] = useState(0.2);
  const [sceneMessage, setSceneMessage] = useState("Preparing map…");
  const [sceneLoadFailed, setSceneLoadFailed] = useState(false);
  const [sceneRetry, setSceneRetry] = useState(0);
  const displayedMapId =
    viewMode === "world"
      ? worldMapInfo?.id
      : viewMode === "city"
        ? cityMapInfo?.id
        : mapId;
  // Measurement state
  const [measure, setMeasure] = useState<{
    start: { x: number; y: number } | null;
    end: { x: number; y: number } | null;
  }>({ start: null, end: null });
  // Reveal state (temporary rectangle while dragging)
  const [revealRect, setRevealRect] = useState<{
    start: { x: number; y: number };
    current: { x: number; y: number };
  } | null>(null);
  const [wallDraft, setWallDraft] = useState<{
    start: { x: number; y: number };
    current: { x: number; y: number };
  } | null>(null);
  const [autoWallsBusy, setAutoWallsBusy] = useState(false);

  // Refs for event handling
  const toolRef = useRef(tool);
  const spawnSavingRef = useRef(false);
  const draggingTokenIdRef = useRef<number | null>(null);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panningRef = useRef<boolean>(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerSentRef = useRef(0);
  const tokenPreviewSentRef = useRef(0);
  const draggingNoteRef = useRef<number | null>(null);
  const noteDragOffsetRef = useRef({ x: 0, y: 0 });
  const resizingNoteRef = useRef<{
    id: number;
    handle: string;
    clientX: number;
    clientY: number;
    width: number;
    height: number;
    x: number;
    y: number;
    rotation: number;
  } | null>(null);
  const rightPointerRef = useRef(false);
  const tokenPreviewRef = useRef(false);
  const tokenOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Track live position of the currently dragged token to avoid
  // re-rendering during dragging.  This map stores temporary x/y
  // coordinates keyed by token id.  On drag end, we commit these
  // positions to state.
  const draggingTokenPosRef = useRef<Record<number, { x: number; y: number }>>(
    {},
  );
  const hasFittedMapRef = useRef(false);

  // Sync toolRef with current tool
  useEffect(() => {
    toolRef.current = tool;
    if (tool !== "measure") {
      // Clear measurement when switching tools
      setMeasure({ start: null, end: null });
    }
    if (tool !== "reveal" && tool !== "fog") {
      // Clear temporary reveal rectangle
      setRevealRect(null);
    }
  }, [tool]);

  // Load map info once
  useEffect(() => {
    async function fetchMap() {
      try {
        setLoadError("");
        hasFittedMapRef.current = false;
        const res = await fetch(`/api/maps/${mapId}`, {
          headers: { Authorization: `Bearer ${user.token}` },
        });
        if (!res.ok)
          throw new Error(`Map metadata failed to load (${res.status})`);
        const data = await res.json();
        setMapInfo(data);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Map failed to load");
      }
    }
    fetchMap();
  }, [mapId, user.token]);
  useEffect(() => {
    if (!["dm", "co_dm"].includes(user.role)) return;
    const load = () =>
      fetch("/api/presence", {
        headers: { Authorization: `Bearer ${user.token}` },
      })
        .then((response) => (response.ok ? response.json() : []))
        .then(setConnectedPlayers);
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [user.role, user.token]);
  useEffect(() => {
    if (user.role === "dm" || user.role === "co_dm")
      fetch("/api/monster-presets", {
        headers: { Authorization: `Bearer ${user.token}` },
      })
        .then((r) => r.json())
        .then(data => {
          if (Array.isArray(data)) { setMonsterPresets(data); setMonsterPresetError(''); }
          else setMonsterPresetError(data.message || 'Could not load the bestiary.');
        }).catch(() => setMonsterPresetError('Could not load the bestiary.'));
  }, [user.role, user.token]);
  const loadPlayerLevels = async () => {
    const [response, featsResponse] = await Promise.all([
      fetch("/api/users/players", {
        headers: { Authorization: `Bearer ${user.token}` },
      }),
      fetch("/api/feats", {
        headers: { Authorization: `Bearer ${user.token}` },
      }),
    ]);
    if (featsResponse.ok) setFeatCatalog(await featsResponse.json());
    if (!response.ok) return;
    const players = await response.json();
    const rows = await Promise.all(
      players.map(async (player: { id: number; username: string }) => {
        const sheet = await fetch(`/api/characters/${player.id}`, {
          headers: { Authorization: `Bearer ${user.token}` },
        }).then((r) => r.json());
        return {
          ...player,
          level:
            Number(sheet.level) ||
            Number((String(sheet.class_level || "").match(/\d+/) || ["0"])[0]),
          character_class:
            sheet.character_class ||
            String(sheet.class_level || "")
              .replace(/\d+/g, "")
              .trim(),
          level_grants: Number(sheet.level_grants) || 0,
          subclass_change_grants: Number(sheet.subclass_change_grants) || 0,
          subclasses: sheet.subclasses || {},
          feats: Array.isArray(sheet.feats) ? sheet.feats : [],
        };
      }),
    );
    setPlayerLevels(rows);
  };
  const openFeatGrant = (player: {
    id: number;
    username: string;
    feats: string[];
  }) => {
    setFeatGrantTarget(player);
    setFeatSearch("");
    setSelectedFeatId("");
  };
  const grantFeat = openFeatGrant;
  const grantSelectedFeat = async () => {
    if (!featGrantTarget || !selectedFeatId) return;
    setFeatGrantBusy(true);
    try {
      const response = await fetch(
        `/api/characters/${featGrantTarget.id}/grant-feat`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ featId: selectedFeatId }),
        },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw Error(result.message || "Feat could not be granted");
      await loadPlayerLevels();
      setFeatGrantTarget(null);
      window.alert(
        `${result.feat.name} was granted to ${featGrantTarget.username}.${result.character.feat_grants?.[result.feat.name]?.status === "pending" ? " The player will be prompted to complete its choices." : ""}`,
      );
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : "Feat could not be granted",
      );
    } finally {
      setFeatGrantBusy(false);
    }
  };

  useEffect(() => {
    if (mapInfo) setGridDraft(mapInfo.grid_size);
  }, [mapInfo?.id, mapInfo?.grid_size]);
  useEffect(() => {
    if (!mapInfo) return;
    let active = true;
    setSceneLoadFailed(false);
    setSceneMessage(`Preparing ${mapInfo.name}…`);
    const image = new Image(),
      source =
        mapInfo.display_url ||
        mapInfo.image_url ||
        `/api/maps/${mapInfo.id}/image`;
    const ready = () => {
      if (active) {
        setSceneMessage("");
        setSceneLoadFailed(false);
      }
    };
    const failed = () => {
      if (active) {
        setSceneMessage(`${mapInfo.name} could not be displayed`);
        setSceneLoadFailed(true);
      }
    };
    const timer = window.setTimeout(failed, 15000);
    image.onload = () => {
      window.clearTimeout(timer);
      ready();
    };
    image.onerror = () => {
      window.clearTimeout(timer);
      failed();
    };
    image.src = `${source}${source.includes("?") ? "&" : "?"}load=${sceneRetry}`;
    if (image.complete && image.naturalWidth) ready();
    return () => {
      active = false;
      window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
    };
  }, [mapInfo?.id, mapInfo?.image_url, mapInfo?.display_url, sceneRetry]);
  useEffect(() => {
    liveTranslateRef.current = translate;
  }, [translate]);
  useEffect(() => {
    fetch(`/api/campaigns/${campaignId}/maps`, {
      headers: { Authorization: `Bearer ${user.token}` },
    })
      .then((response) => (response.ok ? response.json() : []))
      .then((maps: MapInfo[]) => {
        setCampaignMaps(maps);
        setWorldMapInfo(maps.find((map) => map.type === "world") || null);
        const cities = maps.filter(
          (map) => map.type === "city" || map.type === "town",
        );
        setCityMaps(cities);
        setCityMapInfo(
          (current) =>
            cities.find((map) => map.id === current?.id) || cities[0] || null,
        );
      })
      .catch(() => {
        setWorldMapInfo(null);
        setCityMaps([]);
        setCityMapInfo(null);
      });
  }, [campaignId, user.token, mapId]);
  useEffect(() => {
    if (!displayedMapId || viewMode === "battle") {
      setMapEntries([]);
      return;
    }
    fetch(`/api/maps/${displayedMapId}/entries`, {
      headers: { Authorization: `Bearer ${user.token}` },
    })
      .then((response) => (response.ok ? response.json() : []))
      .then((entries: MapEntry[]) =>
        setMapEntries(
          entries.map((entry) => ({
            ...entry,
            destination: campaignMaps.find(
              (map) => map.id === entry.destination_map_id,
            ),
          })),
        ),
      )
      .catch(() => setMapEntries([]));
  }, [displayedMapId, viewMode, user.token, campaignMaps]);
  useEffect(() => {
    if (!displayedMapId) return;
    const saved = localStorage.getItem(
      `vtt-camera-${user.id}-${displayedMapId}`,
    );
    if (saved) {
      try {
        const camera = JSON.parse(saved);
        setScale(Number(camera.scale) || 1);
        const position = { x: Number(camera.x) || 0, y: Number(camera.y) || 0 };
        liveTranslateRef.current = position;
        setTranslate(position);
        hasFittedMapRef.current = true;
        return;
      } catch {}
    }
    hasFittedMapRef.current = false;
  }, [displayedMapId, user.id]);
  useEffect(() => {
    if (!displayedMapId) return;
    const timer = window.setTimeout(
      () =>
        localStorage.setItem(
          `vtt-camera-${user.id}-${displayedMapId}`,
          JSON.stringify({ scale, x: translate.x, y: translate.y }),
        ),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [displayedMapId, user.id, scale, translate]);
  useEffect(() => {
    if (!displayedMapId) return;
    let mounted = true;
    setMapNotes([]);
    const load = () =>
      fetch(`/api/maps/${displayedMapId}/notes`, {
        headers: { Authorization: `Bearer ${user.token}` },
      })
        .then((response) => (response.ok ? response.json() : []))
        .then((notes) => {
          if (mounted && !draggingNoteRef.current && !resizingNoteRef.current)
            setMapNotes(notes);
        })
        .catch(() => {});
    load();
    const timer = window.setInterval(load, 2000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [displayedMapId, user.token]);
  useEffect(() => {
    if (!displayedMapId) return;
    const stream = new EventSource(
      `/api/maps/${displayedMapId}/pointer/stream?token=${encodeURIComponent(user.token)}`,
    );
    stream.onmessage = (event) => {
      try {
        const pointer: PointerData = JSON.parse(event.data);
        setLivePointers((current) => ({
          ...current,
          [pointer.user_id]: pointer,
        }));
        window.setTimeout(
          () =>
            setLivePointers((current) =>
              current[pointer.user_id]?.updated_at === pointer.updated_at
                ? Object.fromEntries(
                    Object.entries(current).filter(
                      ([id]) => Number(id) !== pointer.user_id,
                    ),
                  )
                : current,
            ),
          1800,
        );
      } catch {}
    };
    return () => stream.close();
  }, [displayedMapId, user.token]);
  useEffect(() => {
    const stream = new EventSource(
      `/api/maps/${mapId}/tokens/stream?token=${encodeURIComponent(user.token)}`,
    );
    stream.onopen = () => setLoadError("");
    stream.onmessage = (event) => {
      try {
        const update = JSON.parse(event.data);
        if (update.type === "deleted") {
          setTokens((current) =>
            current.filter((token) => token.id !== Number(update.token_id)),
          );
          return;
        }
        if (!update.token || update.sender_id === user.id) return;
        setTokens((current) => {
          const exists = current.some((token) => token.id === update.token.id);
          return exists
            ? current.map((token) =>
                token.id === update.token.id
                  ? { ...token, ...update.token }
                  : token,
              )
            : [...current, update.token];
        });
      } catch {}
    };
    stream.onerror = () => setLoadError("Live movement reconnecting…");
    return () => stream.close();
  }, [mapId, user.id, user.token]);

  // A player waiting on the world map is moved into the encounter as soon as
  // the DM publishes one. The surrounding character/dice layout never changes.
  useEffect(() => {
    if (user.role !== "player" || !mapInfo) return;
    const checkPublished = async () => {
      const response = await fetch("/api/player-view", {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      if (!response.ok) return;
      const view = await response.json();
      const target = view.activeMap || view.worldMap;
      if (target && target.id !== mapId) {
        setSceneMessage(`Entering ${target.name}…`);
        const image = new Image();
        image.src =
          target.display_url ||
          target.image_url ||
          `/api/maps/${target.id}/image`;
        try {
          await image.decode();
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 220));
        setViewMode(view.activeMap ? "battle" : "world");
        onPublishedMap(target.id, target.type);
      }
    };
    const timer = window.setInterval(checkPublished, 2500);
    return () => window.clearInterval(timer);
  }, [user.role, user.token, mapInfo?.type, mapId, onPublishedMap]);

  const handleMapImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const image = e.currentTarget;
    const naturalWidth = image.naturalWidth;
    const naturalHeight = image.naturalHeight;
    if (!naturalWidth || !naturalHeight) return;
    setSceneMessage("");

    if (viewMode === "battle")
      setMapInfo((current) =>
        current
          ? { ...current, width: naturalWidth, height: naturalHeight }
          : current,
      );

    if (!hasFittedMapRef.current && containerRef.current) {
      const viewport = containerRef.current.getBoundingClientRect();
      const availableWidth = Math.max(1, viewport.width - 32);
      const availableHeight = Math.max(1, viewport.height - 32);
      const fittedScale = Math.min(
        1,
        availableWidth / naturalWidth,
        availableHeight / naturalHeight,
      );
      if (viewMode !== "battle") setMinimumScale(fittedScale);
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
        const [fRes, iRes, wRes, sRes] = await Promise.all([
          fetch(`/api/maps/${mapId}/fog`, {
            headers: { Authorization: `Bearer ${user.token}` },
          }),
          fetch(`/api/maps/${mapId}/initiative`, {
            headers: { Authorization: `Bearer ${user.token}` },
          }),
          fetch(`/api/maps/${mapId}/walls`, {
            headers: { Authorization: `Bearer ${user.token}` },
          }),
          fetch(`/api/maps/${mapId}/spawn-points`, {
            headers: { Authorization: `Bearer ${user.token}` },
          }),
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
        if (sRes.ok && (user.role === "dm" || user.role === "co_dm"))
          setSpawnPoints(await sRes.json());
        // Only fetch tokens if not currently dragging; otherwise wait
        if (!draggingTokenIdRef.current) {
          const tRes = await fetch(`/api/maps/${mapId}/tokens`, {
            headers: { Authorization: `Bearer ${user.token}` },
          });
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
    const interval = setInterval(fetchData, 10000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [mapId, user.token]);

  useEffect(() => {
    visionMaskRef.current = null;
    if (!mapInfo || mapInfo.type !== "dungeon") return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = mapInfo.width;
        canvas.height = mapInfo.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, mapInfo.width, mapInfo.height);
        visionMaskRef.current = context.getImageData(
          0,
          0,
          mapInfo.width,
          mapInfo.height,
        );
        setVisionMaskVersion((value) => value + 1);
      } catch (error) {
        console.warn(
          "Dungeon image could not be sampled for vision blocking",
          error,
        );
      }
    };
    image.src = mapInfo.image_url || `/api/maps/${mapId}/image`;
    return () => {
      image.onload = null;
    };
  }, [
    mapId,
    mapInfo?.id,
    mapInfo?.image_url,
    mapInfo?.width,
    mapInfo?.height,
    mapInfo?.type,
  ]);
  const imageBlockDistance = (
    x: number,
    y: number,
    dx: number,
    dy: number,
    radius: number,
  ) => {
    const mask = visionMaskRef.current;
    if (!mask) return radius;
    for (let distance = 6; distance <= radius; distance += 3) {
      const px = Math.round(x + dx * distance),
        py = Math.round(y + dy * distance);
      if (px < 0 || py < 0 || px >= mask.width || py >= mask.height)
        return Math.max(0, distance - 3);
      const index = (py * mask.width + px) * 4,
        alpha = mask.data[index + 3],
        luminance =
          mask.data[index] * 0.299 +
          mask.data[index + 1] * 0.587 +
          mask.data[index + 2] * 0.114;
      if (alpha > 220 && luminance < 12) return Math.max(0, distance - 3);
    }
    return radius;
  };
  const traceVision = (x: number, y: number, radius: number) => {
    const blockers = walls.filter((wall) => wall.type === "wall" || !wall.open),
      points: { x: number; y: number }[] = [];
    for (let degree = 0; degree < 360; degree += 2) {
      const angle = (degree * Math.PI) / 180,
        dx = Math.cos(angle),
        dy = Math.sin(angle);
      let distance = imageBlockDistance(x, y, dx, dy, radius);
      blockers.forEach((wall) => {
        const sx = wall.x2 - wall.x1,
          sy = wall.y2 - wall.y1,
          denominator = dx * sy - dy * sx;
        if (Math.abs(denominator) < 0.00001) return;
        const qx = wall.x1 - x,
          qy = wall.y1 - y,
          t = (qx * sy - qy * sx) / denominator,
          u = (qx * dy - qy * dx) / denominator;
        if (t >= 0 && u >= 0 && u <= 1) distance = Math.min(distance, t);
      });
      points.push({ x: x + dx * distance, y: y + dy * distance });
    }
    return points;
  };
  // Draw opaque fog for players and a translucent fog indicator for the DM.
  useEffect(() => {
    const canvas = fogCanvasRef.current;
    const info = mapInfo;
    if (!canvas || !info) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = info.width;
    canvas.height = info.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const isDM = user.role === "dm" || user.role === "co_dm";
    const fogColour =
      isDM && !fogPreview ? "rgba(90,90,90,0.48)" : "rgba(0,0,0,1)";
    // Maps begin fully fogged. Operations are replayed in order so a DM can
    // reveal an area and later create fog over it again.
    ctx.fillStyle = fogColour;
    if (info.type === "dungeon" && info.darkness !== false)
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    fog.forEach((record) => {
      try {
        const shape = JSON.parse(record.shape);
        if (record.source === "exploration" && shape.type === "polygon") return;
        ctx.globalCompositeOperation =
          record.mode === "create" ? "source-over" : "destination-out";
        ctx.fillStyle = fogColour;
        ctx.beginPath();
        if (shape.type === "rect") {
          ctx.rect(shape.x, shape.y, shape.width, shape.height);
        } else if (shape.type === "circle") {
          ctx.arc(shape.x, shape.y, shape.radius, 0, Math.PI * 2);
        } else if (shape.type === "polygon" && shape.points) {
          const pts: number[] = shape.points;
          if (pts.length >= 2) {
            ctx.moveTo(pts[0], pts[1]);
            for (let i = 2; i < pts.length; i += 2) {
              ctx.lineTo(pts[i], pts[i + 1]);
            }
            ctx.closePath();
          }
        } else if (shape.type === "vision") {
          const points = traceVision(
            Number(shape.x) || 0,
            Number(shape.y) || 0,
            Math.max(0, Number(shape.radius) || 0),
          );
          points.forEach((point, index) =>
            index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y),
          );
          ctx.closePath();
        }
        ctx.fill();
      } catch (e) {
        console.error("Invalid fog shape", record.shape);
      }
    });
    if (!isDM && info.type === "dungeon" && info.darkness !== false) {
      const ownedTokens = tokens.filter((token) => token.owner_id === user.id);
      ownedTokens.forEach((owned) => {
        const radius = ((owned.vision_range ?? 30) / 5) * info.grid_size;
        const blockers = walls.filter(
          (wall) => wall.type === "wall" || !wall.open,
        );
        const points: { x: number; y: number }[] = [];
        for (let degree = 0; degree < 360; degree += 2) {
          const angle = (degree * Math.PI) / 180;
          const dx = Math.cos(angle);
          const dy = Math.sin(angle);
          let distance = imageBlockDistance(owned.x, owned.y, dx, dy, radius);
          blockers.forEach((wall) => {
            const sx = wall.x2 - wall.x1,
              sy = wall.y2 - wall.y1;
            const denominator = dx * sy - dy * sx;
            if (Math.abs(denominator) < 0.00001) return;
            const qx = wall.x1 - owned.x,
              qy = wall.y1 - owned.y;
            const t = (qx * sy - qy * sx) / denominator;
            const u = (qx * dy - qy * dx) / denominator;
            if (t >= 0 && u >= 0 && u <= 1) distance = Math.min(distance, t);
          });
          points.push({
            x: owned.x + dx * distance,
            y: owned.y + dy * distance,
          });
        }
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        points.forEach((point, index) =>
          index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y),
        );
        ctx.closePath();
        ctx.fill();
      });
    }
    // Reset composite operation
    ctx.globalCompositeOperation = "source-over";
  }, [
    fog,
    mapInfo,
    user.role,
    user.id,
    tokens,
    walls,
    fogPreview,
    visionMaskVersion,
  ]);

  // Draw measurement line on SVG
  useEffect(() => {
    const svg = measureSvgRef.current;
    const info = mapInfo;
    if (!svg || !info) return;
    // Clear existing elements
    while (svg.lastChild) svg.removeChild(svg.lastChild);
    if (measure.start && measure.end) {
      const { start, end } = measure;
      const line = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "line",
      );
      line.setAttribute("x1", start.x.toString());
      line.setAttribute("y1", start.y.toString());
      line.setAttribute("x2", end.x.toString());
      line.setAttribute("y2", end.y.toString());
      line.setAttribute("stroke", "#ffff00");
      line.setAttribute("stroke-width", "2");
      svg.appendChild(line);
      // Compute distance in feet (5 feet per grid square)
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const squares = Math.sqrt(dx * dx + dy * dy) / (info.grid_size || 50);
      const distance = squares * 5;
      const text = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "text",
      );
      text.textContent = distance.toFixed(1) + " ft";
      text.setAttribute("x", ((start.x + end.x) / 2).toString());
      text.setAttribute("y", ((start.y + end.y) / 2 - 5).toString());
      text.setAttribute("fill", "#ffffaa");
      text.setAttribute("font-size", "12");
      text.setAttribute("text-anchor", "middle");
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
    setTranslate((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  };
  const persistExploration = async (token: TokenData, x: number, y: number) => {
    if (
      !token.owner_id ||
      !mapInfo ||
      mapInfo.type !== "dungeon" ||
      mapInfo.darkness === false
    )
      return;
    const response = await fetch(`/api/maps/${mapId}/fog/explore`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ tokenId: token.id, x, y }),
    });
    if (response.ok) {
      const record = await response.json();
      setFog((current) => [...current, record]);
    }
  };

  // Handle mouse down on container for panning, reveal, measure
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    e.preventDefault();
    // If clicking on a token, let token handler handle it
    const target = e.target as HTMLElement;
    if (target.dataset.tokenId) {
      window.setTimeout(() => setMeasure({ start: null, end: null }), 450);
      return;
    }
    const currentTool = toolRef.current;
    if (e.button === 2) {
      e.preventDefault();
      rightPointerRef.current = true;
      const pos = screenToMap(e.clientX, e.clientY);
      const pointer = {
        ...pos,
        user_id: user.id,
        username: user.username,
        colour: personalisation.pointer_colour,
        updated_at: Date.now(),
      };
      setLivePointers((current) => ({ ...current, [user.id]: pointer }));
      setPointerTrail((current) => [
        ...current.slice(-11),
        { ...pointer, id: Date.now() },
      ]);
      setContextTokenId(null);
      return;
    }
    setSelectedTokenId(null);
    setContextTokenId(null);
    setSelectedNoteId(null);
    if (currentTool === "text" && displayedMapId && user.role !== "observer") {
      const text = prompt("Text to place on the map?");
      if (!text?.trim()) return;
      const pos = screenToMap(e.clientX, e.clientY),
        displayInfo =
          viewMode === "world"
            ? worldMapInfo
            : viewMode === "city"
              ? cityMapInfo
              : mapInfo,
        grid = displayInfo?.grid_size || 50;
      fetch(`/api/maps/${displayedMapId}/notes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          text: text.trim(),
          x: pos.x,
          y: pos.y,
          width: grid * 4,
          height: grid * 2,
          rotation: 0,
        }),
      }).then(async (response) => {
        if (response.ok) {
          const created = await response.json();
          setMapNotes((current) => [...current, created]);
          setSelectedNoteId(created.id);
          setTool("pan");
        }
      });
      return;
    } else if (
      currentTool === "entry" &&
      displayedMapId &&
      (user.role === "dm" || user.role === "co_dm")
    ) {
      const pos = screenToMap(e.clientX, e.clientY),
        displayInfo = viewMode === "world" ? worldMapInfo : cityMapInfo,
        destinations = campaignMaps.filter(
          (item) => item.id !== displayedMapId,
        );
      if (!displayInfo || !destinations.length) return;
      setEntryDraft({
        x: pos.x / displayInfo.width,
        y: pos.y / displayInfo.height,
        name: "",
        description: "",
        destination_map_id: destinations[0].id,
        visibility: "visible",
      });
      return;
    } else if (currentTool === "pan") {
      panningRef.current = true;
      panStartRef.current = {
        x: e.clientX - liveTranslateRef.current.x,
        y: e.clientY - liveTranslateRef.current.y,
      };
    } else if (currentTool === "measure") {
      const pos = screenToMap(e.clientX, e.clientY);
      setMeasure({ start: pos, end: pos });
    } else if (
      (currentTool === "reveal" || currentTool === "fog") &&
      (user.role === "dm" || user.role === "co_dm")
    ) {
      const pos = screenToMap(e.clientX, e.clientY);
      setRevealRect({ start: pos, current: pos });
    } else if (
      (currentTool === "interior" || currentTool === "door") &&
      (user.role === "dm" || user.role === "co_dm")
    ) {
      const pos = screenToMap(e.clientX, e.clientY);
      setWallDraft({ start: pos, current: pos });
    } else if (
      currentTool === "spawn" &&
      (user.role === "dm" || user.role === "co_dm")
    ) {
      if (spawnSavingRef.current) return;
      spawnSavingRef.current = true;
      const pos = screenToMap(e.clientX, e.clientY);
      fetch(`/api/maps/${mapId}/spawn-points`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify(pos),
      })
        .then(async (response) => {
          if (!response.ok)
            throw Error(
              (await response.json().catch(() => ({}))).message ||
                "Spawn point could not be saved",
            );
          const created = await response.json();
          setSpawnPoints([created]);
          setTool("pan");
        })
        .catch((error) =>
          alert(
            error instanceof Error
              ? error.message
              : "Spawn point could not be saved",
          ),
        )
        .finally(() => {
          spawnSavingRef.current = false;
        });
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    const currentTool = toolRef.current;
    if (rightPointerRef.current) {
      const pos = screenToMap(e.clientX, e.clientY);
      const pointer = {
        ...pos,
        user_id: user.id,
        username: user.username,
        colour: personalisation.pointer_colour,
        updated_at: Date.now(),
      };
      setLivePointers((current) => ({ ...current, [user.id]: pointer }));
      setPointerTrail((current) => [
        ...current
          .filter((point) => Date.now() - point.updated_at < 1400)
          .slice(-11),
        { ...pointer, id: Date.now() },
      ]);
      if (displayedMapId && Date.now() - pointerSentRef.current > 50) {
        pointerSentRef.current = Date.now();
        fetch(`/api/maps/${displayedMapId}/pointer`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify(pos),
        });
      }
      return;
    }
    if (resizingNoteRef.current) {
      const resize = resizingNoteRef.current,
        angle = (resize.rotation * Math.PI) / 180,
        worldDx = (e.clientX - resize.clientX) / scale,
        worldDy = (e.clientY - resize.clientY) / scale,
        localDx = worldDx * Math.cos(angle) + worldDy * Math.sin(angle),
        localDy = -worldDx * Math.sin(angle) + worldDy * Math.cos(angle);
      let width = resize.width,
        height = resize.height;
      if (resize.handle.includes("e"))
        width = Math.max(40, resize.width + localDx);
      if (resize.handle.includes("w"))
        width = Math.max(40, resize.width - localDx);
      if (resize.handle.includes("s"))
        height = Math.max(24, resize.height + localDy);
      if (resize.handle.includes("n"))
        height = Math.max(24, resize.height - localDy);
      const shiftX =
          ((resize.handle.includes("e")
            ? 1
            : resize.handle.includes("w")
              ? -1
              : 0) *
            (width - resize.width)) /
          2,
        shiftY =
          ((resize.handle.includes("s")
            ? 1
            : resize.handle.includes("n")
              ? -1
              : 0) *
            (height - resize.height)) /
          2,
        x = resize.x + shiftX * Math.cos(angle) - shiftY * Math.sin(angle),
        y = resize.y + shiftX * Math.sin(angle) + shiftY * Math.cos(angle);
      setMapNotes((current) =>
        current.map((note) =>
          note.id === resize.id ? { ...note, width, height, x, y } : note,
        ),
      );
      return;
    }
    if (draggingNoteRef.current) {
      const note = mapNotes.find((item) => item.id === draggingNoteRef.current);
      if (!note) return;
      const pos = screenToMap(e.clientX, e.clientY),
        next = {
          x: pos.x - noteDragOffsetRef.current.x,
          y: pos.y - noteDragOffsetRef.current.y,
        };
      setMapNotes((current) =>
        current.map((item) =>
          item.id === note.id ? { ...item, ...next } : item,
        ),
      );
      return;
    }
    if (draggingTokenIdRef.current) {
      const token = tokens.find(
        (item) => item.id === draggingTokenIdRef.current,
      );
      if (!token) return;
      const pos = screenToMap(e.clientX, e.clientY);
      const newX = pos.x - dragOffsetRef.current.x;
      const newY = pos.y - dragOffsetRef.current.y;
      draggingTokenPosRef.current[token.id] = { x: newX, y: newY };
      if (tokenOriginRef.current)
        setMeasure({
          start: tokenOriginRef.current,
          end: { x: newX, y: newY },
        });
      const element = wrapperRef.current?.querySelector(
        `[data-token-id="${token.id}"]`,
      ) as HTMLElement | null;
      if (element) {
        element.style.left = `${newX - token.size / 2}px`;
        element.style.top = `${newY - token.size / 2}px`;
      }
      if (Date.now() - tokenPreviewSentRef.current > 75) {
        tokenPreviewSentRef.current = Date.now();
        fetch(`/api/tokens/${token.id}/preview`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ x: newX, y: newY }),
        }).catch(() => {});
      }
      return;
    }
    if (panningRef.current && currentTool === "pan") {
      const next = {
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      };
      liveTranslateRef.current = next;
      if (wrapperRef.current) {
        wrapperRef.current.style.left = `${next.x}px`;
        wrapperRef.current.style.top = `${next.y}px`;
      }
    } else if (currentTool === "measure" && measure.start) {
      const pos = screenToMap(e.clientX, e.clientY);
      setMeasure((prev) =>
        prev.start ? { start: prev.start, end: pos } : prev,
      );
    } else if (
      (currentTool === "reveal" || currentTool === "fog") &&
      revealRect
    ) {
      const pos = screenToMap(e.clientX, e.clientY);
      setRevealRect((prev) =>
        prev ? { start: prev.start, current: pos } : null,
      );
    } else if (
      (currentTool === "interior" || currentTool === "door") &&
      wallDraft
    ) {
      const pos = screenToMap(e.clientX, e.clientY);
      setWallDraft((prev) => (prev ? { ...prev, current: pos } : null));
    } else if (currentTool === "pointer") {
      const pos = screenToMap(e.clientX, e.clientY);
      const pointer = {
        ...pos,
        user_id: user.id,
        username: user.username,
        colour: personalisation.pointer_colour,
        updated_at: Date.now(),
      };
      setLivePointers((current) => ({ ...current, [user.id]: pointer }));
      if (displayedMapId && Date.now() - pointerSentRef.current > 50) {
        pointerSentRef.current = Date.now();
        fetch(`/api/maps/${displayedMapId}/pointer`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify(pos),
        });
      }
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    const currentTool = toolRef.current;
    if (e.button === 2 || rightPointerRef.current) {
      rightPointerRef.current = false;
      window.setTimeout(() => {
        setLivePointers((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => Number(id) !== user.id),
          ),
        );
        setPointerTrail([]);
      }, 1400);
      return;
    }
    if (resizingNoteRef.current) {
      const resize = resizingNoteRef.current,
        note = mapNotes.find((item) => item.id === resize.id);
      resizingNoteRef.current = null;
      if (note)
        updateMapNote(note, {
          x: note.x,
          y: note.y,
          width: note.width,
          height: note.height,
        });
      return;
    }
    if (draggingNoteRef.current) {
      const note = mapNotes.find((item) => item.id === draggingNoteRef.current);
      draggingNoteRef.current = null;
      if (note)
        fetch(`/api/notes/${note.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ x: note.x, y: note.y }),
        });
      return;
    }
    if (draggingTokenIdRef.current) {
      const token = tokens.find(
        (item) => item.id === draggingTokenIdRef.current,
      );
      draggingTokenIdRef.current = null;
      if (token) {
        const pos = draggingTokenPosRef.current[token.id];
        if (pos) {
          if (tokenPreviewRef.current && tokenOriginRef.current) {
            const origin = tokenOriginRef.current;
            setTokens((current) =>
              current.map((item) =>
                item.id === token.id ? { ...item, ...origin } : item,
              ),
            );
            const element = wrapperRef.current?.querySelector(
              `[data-token-id="${token.id}"]`,
            ) as HTMLElement | null;
            if (element) {
              element.style.left = `${origin.x - token.size / 2}px`;
              element.style.top = `${origin.y - token.size / 2}px`;
            }
          } else {
            const grid = mapInfo.grid_size || 1;
            const snapped =
              mapInfo.type === "dungeon"
                ? {
                    x: Math.floor(pos.x / grid) * grid + grid / 2,
                    y: Math.floor(pos.y / grid) * grid + grid / 2,
                  }
                : pos;
            setTokens((current) =>
              current.map((item) =>
                item.id === token.id ? { ...item, ...snapped } : item,
              ),
            );
            fetch(`/api/tokens/${token.id}`, {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${user.token}`,
              },
              body: JSON.stringify(snapped),
            }).then((response) => {
              if (response.ok) persistExploration(token, snapped.x, snapped.y);
            });
          }
          delete draggingTokenPosRef.current[token.id];
        }
      }
      tokenPreviewRef.current = false;
      tokenOriginRef.current = null;
      window.setTimeout(() => setMeasure({ start: null, end: null }), 450);
      return;
    }
    if (panningRef.current && currentTool === "pan") {
      panningRef.current = false;
      setTranslate({ ...liveTranslateRef.current });
    } else if (
      (currentTool === "reveal" || currentTool === "fog") &&
      revealRect
    ) {
      // Finalize reveal rectangle and send to server
      const { start, current } = revealRect;
      const x = Math.min(start.x, current.x);
      const y = Math.min(start.y, current.y);
      const w = Math.abs(current.x - start.x);
      const h = Math.abs(current.y - start.y);
      setRevealRect(null);
      const shape = { type: "rect", x, y, width: w, height: h };
      const fogMode = currentTool === "fog" ? "create" : "reveal";
      fetch(`/api/maps/${mapId}/fog/${fogMode}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ shape }),
      })
        .then((res) => {
          if (!res.ok)
            return res.json().then((data) => {
              throw new Error(data.message || "Fog reveal failed");
            });
          return res.json();
        })
        .then((record) => {
          // Append new fog record locally
          setFog((prev) => [...prev, record]);
        })
        .catch((err) => console.error(err));
    } else if (
      (currentTool === "interior" || currentTool === "door") &&
      wallDraft
    ) {
      const draft = wallDraft;
      setWallDraft(null);
      if (currentTool === "interior") {
        const left = Math.min(draft.start.x, draft.current.x),
          right = Math.max(draft.start.x, draft.current.x),
          top = Math.min(draft.start.y, draft.current.y),
          bottom = Math.max(draft.start.y, draft.current.y);
        if (right - left < 5 || bottom - top < 5) return;
        const next = [
          ...interiorRegions,
          { x1: left, y1: top, x2: right, y2: bottom },
        ];
        setInteriorRegions(next);
        setWallPreviewMode("interior");
        setAutoWallPreview(buildInteriorBoundary(next, mapId));
      } else {
        const body = {
          x1: draft.start.x,
          y1: draft.start.y,
          x2: draft.current.x,
          y2: draft.current.y,
          type: "door",
          open: false,
        };
        fetch(`/api/maps/${mapId}/walls`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify(body),
        })
          .then((r) => r.json())
          .then((created) => setWalls((current) => [...current, created]));
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!mapInfo) return;
    e.preventDefault();
    const { clientX, clientY } = e;
    const s = scale;
    const direction = e.deltaY > 0 ? 1 : -1;
    const factor = direction > 0 ? 0.9 : 1.1;
    const lowerBound = viewMode === "battle" ? 0.2 : minimumScale;
    const newScale = Math.max(lowerBound, Math.min(4, s * factor));
    if (Math.abs(newScale - s) < 0.0001) return;
    // Compute world position under cursor
    const rect = containerRef.current!.getBoundingClientRect();
    const offsetX = clientX - rect.left;
    const offsetY = clientY - rect.top;
    const worldX = (offsetX - translate.x) / s;
    const worldY = (offsetY - translate.y) / s;
    // Update scale
    setScale(newScale);
    // Adjust translation so that the point under the cursor remains stationary
    setTranslate({
      x: offsetX - worldX * newScale,
      y: offsetY - worldY * newScale,
    });
  };
  const saveEntry = async () => {
    if (!entryDraft || !displayedMapId) return;
    const response = await fetch(`/api/maps/${displayedMapId}/entries`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(entryDraft),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      alert(body.message || "Entry point could not be saved");
      return;
    }
    const created = {
      ...body,
      destination: campaignMaps.find(
        (item) => item.id === body.destination_map_id,
      ),
    };
    setMapEntries((current) => [...current, created]);
    setEntryDraft(null);
    setTool("pan");
  };
  const travelToEntry = async (entry: MapEntry) => {
    const destination =
      campaignMaps.find((item) => item.id === entry.destination_map_id) ||
      entry.destination;
    if (!destination) return;
    setSceneMessage(`Entering ${destination.name}…`);
    const image = new Image();
    image.src =
      destination.display_url ||
      destination.image_url ||
      `/api/maps/${destination.id}/image`;
    try {
      await image.decode();
    } catch {}
    const response = await fetch(`/api/campaigns/${campaignId}/active-map`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ mapId: destination.id }),
    });
    if (response.ok) {
      await new Promise((resolve) => setTimeout(resolve, 220));
      setSelectedEntry(null);
      onPublishedMap(destination.id, destination.type);
    } else setSceneMessage("");
  };

  // Token event handlers
  const handleTokenMouseDown =
    (token: TokenData) => (e: React.MouseEvent<HTMLImageElement>) => {
      if (e.button === 2) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedTokenId(token.id);
        setContextTokenId(token.id);
        return;
      }
      e.stopPropagation();
      setSelectedTokenId(token.id);
      setContextTokenId(token.id);
      if (toolRef.current !== "token" && toolRef.current !== "pan") return;
      if (user.role === "player" && token.owner_id !== user.id) return;
      if (token.locked && user.role !== "dm" && user.role !== "co_dm") return;
      if (token.locked) return;
      draggingTokenIdRef.current = token.id;
      tokenPreviewRef.current = e.ctrlKey;
      tokenOriginRef.current = { x: token.x, y: token.y };
      setMeasure({
        start: { x: token.x, y: token.y },
        end: { x: token.x, y: token.y },
      });
      const pos = screenToMap(e.clientX, e.clientY);
      dragOffsetRef.current = { x: pos.x - token.x, y: pos.y - token.y };
    };

  const handleTokenMouseMove =
    (token: TokenData) => (e: React.MouseEvent<HTMLImageElement>) => {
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

  const handleTokenMouseUp =
    (token: TokenData) => (e: React.MouseEvent<HTMLImageElement>) => {
      if (draggingTokenIdRef.current !== token.id) return;
      draggingTokenIdRef.current = null;
      // Commit the dragged token's position into state
      const pos = draggingTokenPosRef.current[token.id];
      if (pos) {
        const grid = mapInfo?.grid_size || 1;
        const snapped =
          mapInfo?.type === "dungeon"
            ? {
                x: Math.floor(pos.x / grid) * grid + grid / 2,
                y: Math.floor(pos.y / grid) * grid + grid / 2,
              }
            : pos;
        setTokens((prev) =>
          prev.map((t) =>
            t.id === token.id ? { ...t, x: snapped.x, y: snapped.y } : t,
          ),
        );
        // Persist to server
        fetch(`/api/tokens/${token.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ x: snapped.x, y: snapped.y }),
        }).catch((err) => console.error(err));
        // Clear stored position
        delete draggingTokenPosRef.current[token.id];
      }
    };

  const handleQuickMonster = async () => {
    if (!mapInfo || (user.role !== "dm" && user.role !== "co_dm")) return;
    const name = prompt("Monster name?", "Goblin");
    if (!name) return;
    const hp = Number(prompt("Hit points?", "7")) || 1;
    const ac = Number(prompt("Armor Class?", "15")) || 10;
    const response = await fetch(`/api/maps/${mapId}/tokens`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        name,
        x: mapInfo.grid_size / 2,
        y: mapInfo.grid_size / 2,
        size: mapInfo.grid_size,
        hp,
        ac,
        initiative: 0,
        notes: "Quick monster token",
        conditions: [],
      }),
    });
    if (response.ok) {
      const created = await response.json();
      setTokens((current) => [...current, created]);
    }
  };
  const addMonsterPreset = async (preset: any) => {
    if (!mapInfo) return;
    const response = await fetch(`/api/maps/${mapId}/tokens`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        name: preset.name,
        x: mapInfo.grid_size / 2,
        y: mapInfo.grid_size / 2,
        size: mapInfo.grid_size,
        hp: preset.hp,
        ac: preset.ac,
        initiative: 0,
        conditions: [],
        statblock: preset,
        category: preset.category,
      }),
    });
    if (response.ok) {
      const created = await response.json();
      setTokens((current) => [...current, created]);
      setSelectedTokenId(created.id);
    }
  };
  const placeAsset = async (
    asset: {
      name: string;
      icon: string;
      category: string;
      layer: "prop" | "effect";
    },
    x: number,
    y: number,
  ) => {
    if (!mapInfo || !["dm", "co_dm"].includes(user.role)) return;
    const response = await fetch(`/api/maps/${mapId}/tokens`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        name: asset.name,
        x,
        y,
        size: mapInfo.grid_size,
        rotation: 0,
        notes: asset.icon,
        category: asset.category,
        layer: asset.layer,
        locked: false,
      }),
    });
    if (response.ok) {
      const created = await response.json();
      setTokens((current) => [...current, created]);
      setSelectedTokenId(created.id);
    }
  };
  const updateSelected = async (body: Partial<TokenData>) => {
    if (!selectedToken) return;
    const response = await fetch(`/api/tokens/${selectedToken.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      const changed = await response.json();
      setTokens((current) =>
        current.map((token) =>
          token.id === changed.id ? { ...token, ...changed } : token,
        ),
      );
    }
  };
  const duplicateSelected = async () => {
    if (!selectedToken || !mapInfo) return;
    const response = await fetch(`/api/maps/${mapId}/tokens`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        ...selectedToken,
        id: undefined,
        duplicateOfId: selectedToken.id,
        x: selectedToken.x + mapInfo.grid_size,
        y: selectedToken.y + mapInfo.grid_size,
        size: mapInfo.grid_size,
        ownerId: selectedToken.owner_id,
      }),
    });
    if (response.ok) {
      const created = await response.json();
      setTokens((current) => [...current, created]);
      setSelectedTokenId(created.id);
    }
  };
  const setMonsterHp = async (token: TokenData, hp: number) => {
    if (hp <= 0) {
      await fetch(`/api/tokens/${token.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${user.token}` },
      });
      setTokens((current) => current.filter((item) => item.id !== token.id));
      setInitiative((current) => ({
        ...current,
        order: current.order.filter((id) => id !== token.id),
        current: Math.min(
          current.current,
          Math.max(0, current.order.length - 2),
        ),
      }));
      if (selectedTokenId === token.id) setSelectedTokenId(null);
      return;
    }
    await fetch(`/api/tokens/${token.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ hp }),
    });
    setTokens((current) =>
      current.map((item) => (item.id === token.id ? { ...item, hp } : item)),
    );
  };

  const suggestWalls = async () => {
    if (!mapInfo || autoWallsBusy) return;
    setAutoWallsBusy(true);
    try {
      const response = await fetch(`/api/maps/${mapId}/walls/auto`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ preview: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(result.message || "Walls could not be detected from this map.");
        return;
      }
      setWallPreviewMode("auto");
      setInteriorRegions([]);
      setAutoWallPreview(
        result.map(
          (wall: Omit<WallData, "id" | "map_id" | "open">, index: number) => ({
            ...wall,
            id: -(index + 1),
            map_id: mapId,
            open: false,
          }),
        ),
      );
    } catch (error) {
      alert("Auto-create walls could not reach the server.");
    } finally {
      setAutoWallsBusy(false);
    }
  };
  const applyAutoWallPreview = async () => {
    if (!autoWallPreview.length || autoWallsBusy) return;
    if (wallPreviewMode === "interior") {
      setAutoWallsBusy(true);
      try {
        const response = await fetch(`/api/maps/${mapId}/walls/bulk`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ walls: autoWallPreview }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          alert(result.message || "Interior walls could not be applied.");
          return;
        }
        setWalls((current) => [...current, ...result]);
        setAutoWallPreview([]);
        setInteriorRegions([]);
      } catch (error) {
        alert("Interior walls could not reach the server.");
      } finally {
        setAutoWallsBusy(false);
      }
      return;
    }
    const replaceExisting = walls.length > 0;
    if (
      replaceExisting &&
      !confirm(
        `Replace all ${walls.length} existing wall segments with this detected perimeter? This cannot be undone.`,
      )
    )
      return;
    setAutoWallsBusy(true);
    try {
      const response = await fetch(`/api/maps/${mapId}/walls/auto`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ replaceExisting }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(result.message || "Walls could not be applied.");
        return;
      }
      setWalls((current) =>
        replaceExisting ? result : [...current, ...result],
      );
      setAutoWallPreview([]);
    } catch (error) {
      alert("Auto-create walls could not reach the server.");
    } finally {
      setAutoWallsBusy(false);
    }
  };

  // DM helper to add tokens
  const handleAddToken = () => {
    if (user.role !== "dm" && user.role !== "co_dm") return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const name = prompt("Token name?", file.name) || file.name;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const dataUrl = ev.target?.result as string;
        if (!dataUrl) return;
        const pixelSize = mapInfo?.grid_size || 50;
        const body = {
          name,
          x: 0,
          y: 0,
          size: pixelSize,
          rotation: 0,
          hp: null,
          ac: null,
          initiative: null,
          notes: "",
          conditions: [],
          imageData: dataUrl,
        };
        try {
          const res = await fetch(`/api/maps/${mapId}/tokens`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${user.token}`,
            },
            body: JSON.stringify(body),
          });
          if (!res.ok) {
            const data = await res.json();
            alert("Token upload failed: " + (data.message || "unknown error"));
            return;
          }
          const newToken: any = await res.json();
          setTokens((prev) => [...prev, newToken]);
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
      const res = await fetch(`/api/campaigns/${campaignId}/maps`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      if (!res.ok) return;
      const list: any[] = await res.json();
      const world = list.find((m) => m.type === "world");
      if (!world) {
        alert("No world map exists for this campaign");
        return;
      }
      onOpenWorld(world.id);
    } catch (err) {
      console.error(err);
    }
  };

  // Selected token details update function
  const selectedToken = tokens.find((t) => t.id === selectedTokenId) || null;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !selectedToken ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(
          (event.target as HTMLElement)?.tagName,
        )
      )
        return;
      const canEdit =
        user.role === "dm" ||
        user.role === "co_dm" ||
        selectedToken.owner_id === user.id;
      if (!canEdit || selectedToken.locked) return;
      if (event.key === "Escape") {
        const draggingId = draggingTokenIdRef.current,
          origin = tokenOriginRef.current;
        if (draggingId && origin) {
          const dragged = tokens.find((token) => token.id === draggingId);
          draggingTokenIdRef.current = null;
          delete draggingTokenPosRef.current[draggingId];
          setTokens((current) =>
            current.map((token) =>
              token.id === draggingId ? { ...token, ...origin } : token,
            ),
          );
          if (dragged)
            fetch(`/api/tokens/${draggingId}/preview`, {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${user.token}`,
              },
              body: JSON.stringify(origin),
            }).catch(() => {});
          setMeasure({ start: null, end: null });
          tokenOriginRef.current = null;
          return;
        }
        setSelectedTokenId(null);
        setContextTokenId(null);
        return;
      }
      if (
        event.key === "Delete" &&
        (user.role === "dm" || user.role === "co_dm")
      ) {
        if (confirm(`Delete ${selectedToken.name}?`))
          fetch(`/api/tokens/${selectedToken.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${user.token}` },
          }).then(() =>
            setTokens((current) =>
              current.filter((token) => token.id !== selectedToken.id),
            ),
          );
        return;
      }
      const directions: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const direction = directions[event.key];
      if (!direction || !mapInfo) return;
      event.preventDefault();
      const amount = event.shiftKey
        ? mapInfo.grid_size
        : Math.max(1, mapInfo.grid_size / 5);
      const next = {
        x: selectedToken.x + direction[0] * amount,
        y: selectedToken.y + direction[1] * amount,
      };
      setTokens((current) =>
        current.map((token) =>
          token.id === selectedToken.id ? { ...token, ...next } : token,
        ),
      );
      fetch(`/api/tokens/${selectedToken.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify(next),
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedToken,
    user.id,
    user.role,
    user.token,
    mapInfo?.grid_size,
    tokens,
  ]);
  const conditionOptions = [
    "Blinded",
    "Charmed",
    "Deafened",
    "Frightened",
    "Grappled",
    "Incapacitated",
    "Invisible",
    "Paralyzed",
    "Petrified",
    "Poisoned",
    "Prone",
    "Restrained",
    "Stunned",
    "Unconscious",
    "Concentrating",
  ];
  const getConditions = (token: TokenData): string[] => {
    if (Array.isArray(token.conditions)) return token.conditions;
    try {
      const parsed = JSON.parse(token.conditions || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const setTokenConditions = (conditions: string[]) =>
    updateTokenField("conditions", conditions);
  const updateTokenField = (field: string, value: any) => {
    if (!selectedToken) return;
    const body: any = {};
    body[field] = value;
    fetch(`/api/tokens/${selectedToken.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(body),
    });
    setTokens((prev) =>
      prev.map((t) =>
        t.id === selectedToken.id ? { ...t, [field]: value } : t,
      ),
    );
  };
  const updateMapNote = async (note: MapNote, changes: Partial<MapNote>) => {
    const response = await fetch(`/api/notes/${note.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(changes),
    });
    if (response.ok) {
      const updated = await response.json();
      setMapNotes((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    }
  };
  const deleteMapNote = async (note: MapNote) => {
    if (!confirm("Delete this map text?")) return;
    const response = await fetch(`/api/notes/${note.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${user.token}` },
    });
    if (response.ok) {
      setMapNotes((current) => current.filter((item) => item.id !== note.id));
      setSelectedNoteId(null);
    }
  };
  const fittedNoteFont = (note: MapNote) => {
    for (let size = Math.min(96, note.height * 0.75); size >= 7; size -= 1) {
      const chars = Math.max(1, Math.floor((note.width - 12) / (size * 0.58))),
        lines = note.text
          .split(/\r?\n/)
          .reduce(
            (total, line) =>
              total + Math.max(1, Math.ceil(line.length / chars)),
            0,
          );
      if (lines * size * 1.18 <= note.height - 8) return size;
    }
    return 7;
  };

  if (!mapInfo) {
    return (
      <div style={{ padding: "1rem", color: "#fff" }}>
        {loadError || "Loading map..."}
      </div>
    );
  }

  return (
    <div
      className="vtt-table"
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 2fr) minmax(320px, 0.9fr)",
        gridTemplateRows: "minmax(0, 1fr) 190px",
        gridTemplateAreas: '"map side" "hud side"',
        height: "100vh",
        gap: 6,
        padding: 6,
        boxSizing: "border-box",
      }}
    >
      {/* Left: map viewport */}
      <div
        className="vtt-map-frame"
        style={{
          gridArea: "map",
          position: "relative",
          overflow: "hidden",
          borderRadius: 6,
          userSelect: "none",
          touchAction: "none",
          cursor:
            tool === "pan"
              ? panningRef.current
                ? "grabbing"
                : "grab"
              : "crosshair",
        }}
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        onWheel={handleWheel}
        onDragOver={(e) => {
          if (["dm", "co_dm"].includes(user.role)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          const index = Number(
            e.dataTransfer.getData("application/x-vtt-asset"),
          );
          const asset = MAP_ASSETS[index];
          if (asset) {
            const pos = screenToMap(e.clientX, e.clientY);
            placeAsset(asset, pos.x, pos.y);
          }
        }}
      >
        {sceneMessage && (
          <div className="scene-transition">
            {!sceneLoadFailed && <span className="scene-transition__spinner" />}
            <strong>{sceneMessage}</strong>
            {sceneLoadFailed && (
              <>
                <small>
                  The previous screen is still safe. Check the connection and
                  try again.
                </small>
                <button onClick={() => setSceneRetry((value) => value + 1)}>
                  Retry map
                </button>
              </>
            )}
          </div>
        )}
        {(user.role === "dm" || user.role === "co_dm") && (
          <button
            onClick={onBack}
            style={{
              position: "absolute",
              top: "0.5rem",
              left: "0.5rem",
              zIndex: 10,
            }}
          >
            Campaign
          </button>
        )}
        <button
          onClick={onOpenLogs}
          style={{
            position: "absolute",
            top: "0.5rem",
            left: user.role === "player" ? "0.5rem" : "6rem",
            zIndex: 10,
          }}
        >
          Logs
        </button>
        {(user.role === "dm" || user.role === "co_dm") && (
          <button
            onClick={() => setAssetDockOpen((open) => !open)}
            style={{
              position: "absolute",
              top: ".5rem",
              left: "11rem",
              zIndex: 15,
            }}
          >
            Assets
          </button>
        )}
        {(user.role === "dm" || user.role === "co_dm") && (
          <button
            onClick={() => {
              setLevelPanelOpen(true);
              loadPlayerLevels();
            }}
            style={{
              position: "absolute",
              top: ".5rem",
              left: "15.5rem",
              zIndex: 15,
            }}
          >
            Player Levels
          </button>
        )}
        {(user.role === "dm" || user.role === "co_dm") && (
          <button
            className="dm-tools-toggle"
            onClick={() => setDmToolsOpen((open) => !open)}
            aria-expanded={dmToolsOpen}
            title={
              dmToolsOpen ? "Hide DM map settings" : "Show DM map settings"
            }
          >
            ⚙
          </button>
        )}
        {levelPanelOpen && (
          <div
            className="level-manager-backdrop"
            onMouseDown={() => setLevelPanelOpen(false)}
          >
            <section
              className="level-manager folio"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="level-manager-title">
                <h3>Players &amp; Character Grants</h3>
                <button onClick={() => setLevelPanelOpen(false)}>Close</button>
              </div>
              <h4>Connected now</h4>
              <div className="connected-list">
                {connectedPlayers.map((player) => (
                  <span key={player.id}>
                    <i />
                    {player.username}
                    <small>{player.role}</small>
                  </span>
                ))}
                {!connectedPlayers.length && (
                  <small>No active connections in the last minute.</small>
                )}
              </div>
              <p>
                Level-ups and extra feats can only be granted by the DM. Custom
                and homebrew feat names are accepted.
              </p>
              {playerLevels.map((player) => (
                <div className="level-player" key={player.id}>
                  <span>
                    <strong>{player.username}</strong>
                    <small>
                      {player.character_class || "Class not selected"} · Level{" "}
                      {player.level || "not set"}
                      {player.level_grants
                        ? ` · ${player.level_grants} level-up available`
                        : ""}
                      {player.subclass_change_grants
                        ? ` · ${player.subclass_change_grants} subclass change available`
                        : ""}
                    </small>
                    {Object.keys(player.subclasses).length > 0 && (
                      <small>
                        Subclasses: {Object.entries(player.subclasses)
                          .map(([name, subclass]) => `${name}: ${subclass}`)
                          .join(", ")}
                      </small>
                    )}
                    {player.feats.length > 0 && (
                      <small>Feats: {player.feats.join(", ")}</small>
                    )}
                  </span>
                  <div>
                    <button
                      onClick={async () => {
                        const response = await fetch(
                          `/api/characters/${player.id}/export-pdf`,
                          {
                            headers: { Authorization: `Bearer ${user.token}` },
                          },
                        );
                        if (!response.ok) return;
                        const blob = await response.blob(),
                          link = document.createElement("a");
                        link.href = URL.createObjectURL(blob);
                        link.download = player.username + "-character.pdf";
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
                      }}
                    >
                      Export PDF
                    </button>
                    <button onClick={() => grantFeat(player)}>
                      Grant Feat
                    </button>
                    <button
                      onClick={async () => {
                        const response = await fetch(
                          `/api/characters/${player.id}/grant-subclass-change`,
                          {
                            method: "POST",
                            headers: { Authorization: `Bearer ${user.token}` },
                          },
                        );
                        if (response.ok) loadPlayerLevels();
                      }}
                    >
                      Grant Subclass Change
                    </button>
                    <button
                      onClick={async () => {
                        const response = await fetch(
                          `/api/characters/${player.id}/grant-level`,
                          {
                            method: "POST",
                            headers: { Authorization: `Bearer ${user.token}` },
                          },
                        );
                        if (response.ok) loadPlayerLevels();
                      }}
                    >
                      Grant Level-Up
                    </button>
                  </div>
                </div>
              ))}
              {user.role === "dm" && (
                <section className="wipe-data">
                  <h4>Wipe VTT memory</h4>
                  <p>
                    This permanently deletes every campaign, map record, token,
                    character sheet, level-up, fog state and roll log. Export
                    every player PDF first. User login accounts are retained.
                  </p>
                  <button
                    onClick={async () => {
                      if (
                        !confirm(
                          "WARNING: This permanently wipes all VTT campaign and character data. Have you exported every player PDF?",
                        )
                      )
                        return;
                      const confirmation = prompt(
                        "Type WIPE ALL VTT DATA to continue.",
                      );
                      if (confirmation !== "WIPE ALL VTT DATA") return;
                      const response = await fetch("/api/admin/wipe-data", {
                        method: "POST",
                        headers: {
                          "Content-Type": "application/json",
                          Authorization: `Bearer ${user.token}`,
                        },
                        body: JSON.stringify({ confirmation }),
                      });
                      const result = await response.json().catch(() => ({}));
                      alert(result.message || "Wipe failed");
                      if (response.ok) onBack();
                    }}
                  >
                    Wipe All VTT Data
                  </button>
                </section>
              )}
            </section>
          </div>
        )}
        {featGrantTarget && (
          <div
            className="level-manager-backdrop"
            onMouseDown={() => setFeatGrantTarget(null)}
          >
            <section
              className="feat-grant-dialog folio"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="level-manager-title">
                <div>
                  <h3>Grant a feat to {featGrantTarget.username}</h3>
                  <small>
                    The player completes any choices after the feat is granted.
                  </small>
                </div>
                <button onClick={() => setFeatGrantTarget(null)}>Close</button>
              </div>
              <input
                autoFocus
                placeholder="Search feats…"
                value={featSearch}
                onChange={(event) => setFeatSearch(event.target.value)}
              />
              <div className="feat-grant-results">
                {featCatalog
                  .filter(
                    (feat) =>
                      !featGrantTarget.feats.includes(feat.name) &&
                      `${feat.name} ${feat.category} ${feat.description}`
                        .toLowerCase()
                        .includes(featSearch.toLowerCase()),
                  )
                  .map((feat) => (
                    <button
                      key={feat.id}
                      className={selectedFeatId === feat.id ? "selected" : ""}
                      onClick={() => setSelectedFeatId(feat.id)}
                    >
                      <strong>{feat.name}</strong>
                      <small>
                        {feat.category}
                        {feat.abilityChoices?.length || feat.playerChoices
                          ? " · player choice required"
                          : " · activates immediately"}
                      </small>
                      <p>{feat.description}</p>
                    </button>
                  ))}
              </div>
              <div className="feat-grant-actions">
                <button onClick={() => setFeatGrantTarget(null)}>Cancel</button>
                <button
                  disabled={!selectedFeatId || featGrantBusy}
                  onClick={grantSelectedFeat}
                >
                  {featGrantBusy ? "Granting…" : "Grant selected feat"}
                </button>
              </div>
            </section>
          </div>
        )}
        {entryDraft && (
          <div
            className="level-manager-backdrop"
            onMouseDown={() => setEntryDraft(null)}
          >
            <section
              className="map-entry-dialog folio"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <h3>Create map entry</h3>
              <label>
                Location name
                <input
                  autoFocus
                  value={entryDraft.name}
                  placeholder={
                    campaignMaps.find(
                      (item) => item.id === entryDraft.destination_map_id,
                    )?.name || "Location"
                  }
                  onChange={(event) =>
                    setEntryDraft({ ...entryDraft, name: event.target.value })
                  }
                />
              </label>
              <label>
                Destination
                <select
                  value={entryDraft.destination_map_id}
                  onChange={(event) =>
                    setEntryDraft({
                      ...entryDraft,
                      destination_map_id: Number(event.target.value),
                    })
                  }
                >
                  {campaignMaps
                    .filter((item) => item.id !== displayedMapId)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.type})
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Player visibility
                <select
                  value={entryDraft.visibility}
                  onChange={(event) =>
                    setEntryDraft({
                      ...entryDraft,
                      visibility: event.target.value as any,
                    })
                  }
                >
                  <option value="visible">Always visible</option>
                  <option value="discovered">Discovered</option>
                  <option value="hidden">DM only</option>
                </select>
              </label>
              <label>
                Description
                <textarea
                  rows={4}
                  value={entryDraft.description}
                  onChange={(event) =>
                    setEntryDraft({
                      ...entryDraft,
                      description: event.target.value,
                    })
                  }
                />
              </label>
              <div>
                <button onClick={() => setEntryDraft(null)}>Cancel</button>
                <button onClick={saveEntry}>Save entry point</button>
              </div>
            </section>
          </div>
        )}
        {selectedEntry && (
          <div
            className="map-entry-card"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              className="map-entry-card__close"
              onClick={() => setSelectedEntry(null)}
            >
              ×
            </button>
            <span className="map-entry-card__icon">
              {selectedEntry.icon || "🏰"}
            </span>
            <h3>{selectedEntry.name}</h3>
            <p>
              {selectedEntry.description ||
                `Passage to ${selectedEntry.destination?.name || "this location"}.`}
            </p>
            <small>
              Destination: {selectedEntry.destination?.name || "Unavailable"}
            </small>
            {(user.role === "dm" || user.role === "co_dm") && (
              <div>
                <button onClick={() => travelToEntry(selectedEntry)}>
                  Take party here
                </button>
                <button
                  className="danger"
                  onClick={async () => {
                    if (!confirm(`Delete ${selectedEntry.name}?`)) return;
                    const response = await fetch(
                      `/api/map-entries/${selectedEntry.id}`,
                      {
                        method: "DELETE",
                        headers: { Authorization: `Bearer ${user.token}` },
                      },
                    );
                    if (response.ok) {
                      setMapEntries((current) =>
                        current.filter((item) => item.id !== selectedEntry.id),
                      );
                      setSelectedEntry(null);
                    }
                  }}
                >
                  Delete marker
                </button>
              </div>
            )}
          </div>
        )}
        {(user.role === "dm" || user.role === "co_dm") && assetDockOpen && (
          <aside
            className="asset-dock"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {MAP_ASSETS.map((asset, index) => (
              <button
                key={asset.name}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    "application/x-vtt-asset",
                    String(index),
                  );
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onDoubleClick={() =>
                  placeAsset(asset, mapInfo.width / 2, mapInfo.height / 2)
                }
              >
                <span>{asset.icon}</span>
                <small>{asset.name}</small>
              </button>
            ))}
          </aside>
        )}
        <div
          className="map-view-toggle"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            disabled={viewMode === "battle"}
            onClick={() => setViewMode("battle")}
          >
            {mapInfo.type === "city" || mapInfo.type === "town"
              ? "City Map"
              : "Dungeon Map"}
          </button>
          <button
            disabled={viewMode === "world" || !worldMapInfo}
            onClick={() => {
              setViewMode("world");
              setTool("pan");
            }}
          >
            World Map
          </button>
          <select
            aria-label="City map"
            value={viewMode === "city" ? cityMapInfo?.id || "" : ""}
            disabled={!cityMaps.length}
            onChange={(event) => {
              const selected = cityMaps.find(
                (map) => map.id === Number(event.target.value),
              );
              if (selected) {
                setCityMapInfo(selected);
                setViewMode("city");
                setTool("pan");
              }
            }}
          >
            <option value="">City Maps</option>
            {cityMaps.map((city) => (
              <option key={city.id} value={city.id}>
                {city.name}
              </option>
            ))}
          </select>
        </div>
        {viewMode !== "battle" &&
          (viewMode === "world" ? worldMapInfo : cityMapInfo) && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              style={{
                position: "absolute",
                top: 44,
                left: "50%",
                transform: "translateX(-50%)",
                zIndex: 40,
                display: "flex",
                alignItems: "center",
                gap: 5,
                padding: 5,
                background: "rgba(25,29,38,.92)",
                border: "1px solid #566070",
                borderRadius: 6,
              }}
            >
              <button
                onClick={() =>
                  setScale((value) => Math.max(minimumScale, value / 1.2))
                }
              >
                −
              </button>
              <span style={{ minWidth: 48, textAlign: "center" }}>
                {Math.round(scale * 100)}%
              </span>
              <button
                onClick={() => setScale((value) => Math.min(4, value * 1.2))}
              >
                +
              </button>
              <button
                onClick={() => {
                  const viewport = containerRef.current,
                    displayMap =
                      viewMode === "world" ? worldMapInfo : cityMapInfo;
                  if (!viewport || !displayMap) return;
                  const next =
                    Math.min(
                      viewport.clientWidth / displayMap.width,
                      viewport.clientHeight / displayMap.height,
                    ) * 0.96;
                  setMinimumScale(next);
                  setScale(next);
                  const position = {
                    x: (viewport.clientWidth - displayMap.width * next) / 2,
                    y: (viewport.clientHeight - displayMap.height * next) / 2,
                  };
                  liveTranslateRef.current = position;
                  setTranslate(position);
                }}
              >
                Fit map
              </button>
              {(user.role === "dm" || user.role === "co_dm") && (
                <button
                  className={tool === "entry" ? "active" : ""}
                  onClick={() => setTool(tool === "entry" ? "pan" : "entry")}
                >
                  📍 {tool === "entry" ? "Click map" : "Add entry"}
                </button>
              )}
              <small>Wheel to zoom · drag to pan</small>
            </div>
          )}
        {viewMode === "battle" && mapInfo.type === "world" && (
          <div
            className="map-alternate-view no-battlemap"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <strong>No battlemap</strong>
          </div>
        )}
        {(user.role === "dm" || user.role === "co_dm") &&
          dmToolsOpen &&
          viewMode === "battle" &&
          mapInfo.type !== "world" && (
            <div
              className="dm-map-controls"
              onMouseDown={(e) => e.stopPropagation()}
              onMouseMove={(e) => e.stopPropagation()}
              onMouseUp={(e) => e.stopPropagation()}
            >
              <strong>DM Map Controls</strong>
              <label>
                Grid: {gridDraft}px = 5 ft
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    type="range"
                    min="5"
                    max="300"
                    value={gridDraft}
                    onChange={(e) => {
                      setGridDraft(Number(e.target.value));
                      setGridMessage("");
                    }}
                    style={{ flex: 1 }}
                  />
                  <input
                    aria-label="Grid size in pixels"
                    type="number"
                    min="5"
                    max="500"
                    value={gridDraft}
                    onChange={(e) => {
                      setGridDraft(
                        Math.max(5, Math.min(500, Number(e.target.value) || 5)),
                      );
                      setGridMessage("");
                    }}
                    style={{ width: 65 }}
                  />
                </div>
              </label>
              <button
                onClick={async () => {
                  setGridMessage("Saving…");
                  const response = await fetch(`/api/maps/${mapId}`, {
                    method: "PUT",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${user.token}`,
                    },
                    body: JSON.stringify({ gridSize: gridDraft }),
                  });
                  if (response.ok) {
                    setMapInfo(await response.json());
                    setGridMessage("Grid saved");
                  } else {
                    const error = await response.json().catch(() => ({}));
                    setGridMessage(error.message || "Grid could not be saved");
                  }
                }}
              >
                {gridMessage === "Saving…" ? "Saving…" : "Save Grid Scale"}
              </button>
              {gridMessage && gridMessage !== "Saving…" && (
                <small>{gridMessage}</small>
              )}
              {mapInfo.type === "dungeon" && (
                <>
                  <button disabled={autoWallsBusy} onClick={suggestWalls}>
                    {autoWallsBusy
                      ? "Detecting Walls…"
                      : wallPreviewMode === "auto" && autoWallPreview.length
                        ? "Refresh Wall Preview"
                        : "Preview Auto Walls"}
                  </button>
                  {autoWallPreview.length > 0 && (
                    <>
                      <button
                        disabled={autoWallsBusy}
                        onClick={applyAutoWallPreview}
                      >
                        Apply {autoWallPreview.length} Walls
                      </button>
                      <button
                        disabled={autoWallsBusy}
                        onClick={() => {
                          setAutoWallPreview([]);
                          setInteriorRegions([]);
                        }}
                      >
                        Cancel Preview
                      </button>
                    </>
                  )}
                  <button
                    onClick={async () => {
                      const response = await fetch(`/api/maps/${mapId}`, {
                        method: "PUT",
                        headers: {
                          "Content-Type": "application/json",
                          Authorization: `Bearer ${user.token}`,
                        },
                        body: JSON.stringify({ darkness: !mapInfo.darkness }),
                      });
                      if (response.ok) setMapInfo(await response.json());
                    }}
                  >
                    {mapInfo.darkness ? "Disable Darkness" : "Enable Darkness"}
                  </button>
                </>
              )}
              <button
                onClick={() =>
                  fetch(`/api/campaigns/${campaignId}/active-map`, {
                    method: "PUT",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${user.token}`,
                    },
                    body: JSON.stringify({ mapId }),
                  })
                }
              >
                Publish This Map to Players
              </button>
              <button
                onClick={() =>
                  fetch(`/api/campaigns/${campaignId}/active-map`, {
                    method: "PUT",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${user.token}`,
                    },
                    body: JSON.stringify({ mapId: null }),
                  })
                }
                style={{ background: "#7a3030", color: "#fff" }}
              >
                Depublish Battlemap
              </button>
            </div>
          )}
        {/* Map wrapper: translates and scales the map and overlay elements */}
        <div
          ref={wrapperRef}
          className={
            viewMode !== "battle" ? "map-wrapper world-display" : "map-wrapper"
          }
          style={
            {
              position: "absolute",
              left: translate.x,
              top: translate.y,
              transform: `scale(${scale})`,
              transformOrigin: "0 0",
              "--map-scale": scale,
              width:
                viewMode === "world" && worldMapInfo
                  ? worldMapInfo.width
                  : viewMode === "city" && cityMapInfo
                    ? cityMapInfo.width
                    : mapInfo.width,
              height:
                viewMode === "world" && worldMapInfo
                  ? worldMapInfo.height
                  : viewMode === "city" && cityMapInfo
                    ? cityMapInfo.height
                    : mapInfo.height,
            } as React.CSSProperties
          }
        >
          {/* Map image */}
          <img
            src={
              viewMode === "world" && worldMapInfo
                ? worldMapInfo.display_url ||
                  worldMapInfo.image_url ||
                  `/api/maps/${worldMapInfo.id}/image`
                : viewMode === "city" && cityMapInfo
                  ? cityMapInfo.display_url ||
                    cityMapInfo.image_url ||
                    `/api/maps/${cityMapInfo.id}/image`
                  : mapInfo.image_url || `/api/maps/${mapInfo.id}/image`
            }
            alt={
              viewMode === "world" && worldMapInfo
                ? worldMapInfo.name
                : viewMode === "city" && cityMapInfo
                  ? cityMapInfo.name
                  : mapInfo.name
            }
            draggable={false}
            onLoad={handleMapImageLoad}
            onError={() => {
              setLoadError("The map image could not be loaded");
              setSceneMessage(
                `${viewMode === "world" ? worldMapInfo?.name : viewMode === "city" ? cityMapInfo?.name : mapInfo.name} could not be displayed`,
              );
              setSceneLoadFailed(true);
            }}
            style={
              {
                width:
                  viewMode === "world" && worldMapInfo
                    ? worldMapInfo.width
                    : viewMode === "city" && cityMapInfo
                      ? cityMapInfo.width
                      : mapInfo.width,
                height:
                  viewMode === "world" && worldMapInfo
                    ? worldMapInfo.height
                    : viewMode === "city" && cityMapInfo
                      ? cityMapInfo.height
                      : mapInfo.height,
                display: "block",
                userSelect: "none",
                WebkitUserDrag: "none",
                pointerEvents: "none",
              } as React.CSSProperties
            }
          />
          {viewMode !== "battle" &&
            mapEntries.map((entry) => (
              <button
                key={entry.id}
                className={`map-entry-marker ${entry.visibility}`}
                style={{ left: `${entry.x * 100}%`, top: `${entry.y * 100}%` }}
                title={entry.name}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setSelectedEntry(entry);
                }}
              >
                <span>{entry.icon || "🏰"}</span>
                <b>{entry.name}</b>
              </button>
            ))}
          {/* Grid overlay aligned to the map's configured grid size. */}
          {mapInfo.type !== "world" && mapInfo.grid_size > 0 && (
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
                backgroundImage:
                  "linear-gradient(to right, rgba(255,255,255,0.24) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.24) 1px, transparent 1px)",
                backgroundSize: `${user.role === "dm" || user.role === "co_dm" ? gridDraft : mapInfo.grid_size}px ${user.role === "dm" || user.role === "co_dm" ? gridDraft : mapInfo.grid_size}px`,
              }}
            />
          )}
          {/* Fog canvas: opaque for players, translucent indicator for DMs. */}
          <canvas
            ref={fogCanvasRef}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              zIndex: user.role === "player" ? 20 : 5,
              pointerEvents: "none",
            }}
          />
          {/* Measurement SVG overlay */}
          <svg
            ref={measureSvgRef}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: mapInfo.width,
              height: mapInfo.height,
              pointerEvents: "none",
            }}
          />
          {(user.role === "dm" || user.role === "co_dm") && (
            <svg
              style={{
                position: "absolute",
                inset: 0,
                width: mapInfo.width,
                height: mapInfo.height,
                zIndex: 7,
                pointerEvents: "none",
              }}
            >
              {walls.map((wall) => (
                <line
                  key={wall.id}
                  x1={wall.x1}
                  y1={wall.y1}
                  x2={wall.x2}
                  y2={wall.y2}
                  stroke={
                    wall.type === "door"
                      ? wall.open
                        ? "#66ff99"
                        : "#ffb74d"
                      : "#ef5350"
                  }
                  strokeWidth={Math.max(3, mapInfo.grid_size / 14)}
                  strokeDasharray={wall.type === "door" ? "8 5" : undefined}
                  style={{ pointerEvents: "stroke" }}
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (wall.type === "door") {
                      const response = await fetch(`/api/walls/${wall.id}`, {
                        method: "PUT",
                        headers: {
                          "Content-Type": "application/json",
                          Authorization: `Bearer ${user.token}`,
                        },
                        body: JSON.stringify({ open: !wall.open }),
                      });
                      if (response.ok) {
                        const changed = await response.json();
                        setWalls((current) =>
                          current.map((item) =>
                            item.id === wall.id ? changed : item,
                          ),
                        );
                      }
                    } else if (confirm("Delete this wall?")) {
                      await fetch(`/api/walls/${wall.id}`, {
                        method: "DELETE",
                        headers: { Authorization: `Bearer ${user.token}` },
                      });
                      setWalls((current) =>
                        current.filter((item) => item.id !== wall.id),
                      );
                    }
                  }}
                />
              ))}
              {autoWallPreview.map((wall) => (
                <line
                  key={`preview-${wall.id}`}
                  x1={wall.x1}
                  y1={wall.y1}
                  x2={wall.x2}
                  y2={wall.y2}
                  stroke="#00e5ff"
                  strokeWidth={Math.max(4, mapInfo.grid_size / 11)}
                />
              ))}
              {wallDraft &&
                (tool === "interior" ? (
                  <rect
                    x={Math.min(wallDraft.start.x, wallDraft.current.x)}
                    y={Math.min(wallDraft.start.y, wallDraft.current.y)}
                    width={Math.abs(wallDraft.current.x - wallDraft.start.x)}
                    height={Math.abs(wallDraft.current.y - wallDraft.start.y)}
                    fill="rgba(239,83,80,.12)"
                    stroke="#ef5350"
                    strokeWidth="4"
                  />
                ) : (
                  <line
                    x1={wallDraft.start.x}
                    y1={wallDraft.start.y}
                    x2={wallDraft.current.x}
                    y2={wallDraft.current.y}
                    stroke="#ffb74d"
                    strokeWidth="4"
                  />
                ))}
            </svg>
          )}
          {(user.role === "dm" || user.role === "co_dm") &&
            spawnPoints.map((point) => (
              <button
                key={point.id}
                className="spawn-marker"
                style={{ left: point.x, top: point.y }}
                title="Party Spawn - click to remove; place a new one to move it"
                onClick={async (e) => {
                  e.stopPropagation();
                  const response = await fetch(
                    `/api/spawn-points/${point.id}`,
                    {
                      method: "DELETE",
                      headers: { Authorization: `Bearer ${user.token}` },
                    },
                  );
                  if (response.ok) setSpawnPoints([]);
                }}
              >
                S
              </button>
            ))}
          {mapNotes.map((note) => {
            const canEdit =
              note.user_id === user.id ||
              user.role === "dm" ||
              user.role === "co_dm";
            return (
              <div
                key={note.id}
                data-note-id={note.id}
                className="map-text-note"
                style={
                  {
                    left: note.x - note.width / 2,
                    top: note.y - note.height / 2,
                    width: note.width,
                    height: note.height,
                    fontSize: fittedNoteFont(note),
                    transform: `rotate(${note.rotation || 0}deg)`,
                    outline:
                      selectedNoteId === note.id ? "3px solid #ffd54f" : "none",
                    "--note-rotation": `${note.rotation || 0}deg`,
                  } as React.CSSProperties
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelectedNoteId(note.id);
                  setSelectedTokenId(null);
                  if (!canEdit || e.button !== 0) return;
                  const pos = screenToMap(e.clientX, e.clientY);
                  draggingNoteRef.current = note.id;
                  noteDragOffsetRef.current = {
                    x: pos.x - note.x,
                    y: pos.y - note.y,
                  };
                }}
                title={`${note.username}: ${note.text}`}
              >
                <span>{note.text}</span>
                {canEdit && selectedNoteId === note.id && (
                  <>
                    {["n", "ne", "e", "se", "s", "sw", "w", "nw"].map(
                      (handle) => (
                        <i
                          key={handle}
                          className={`text-resize-handle text-resize-${handle}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            resizingNoteRef.current = {
                              id: note.id,
                              handle,
                              clientX: e.clientX,
                              clientY: e.clientY,
                              width: note.width,
                              height: note.height,
                              x: note.x,
                              y: note.y,
                              rotation: note.rotation || 0,
                            };
                          }}
                        />
                      ),
                    )}
                    <div
                      className="text-note-menu"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <button
                        title="Edit text"
                        onClick={() => {
                          const text = prompt("Edit map text", note.text);
                          if (text?.trim())
                            updateMapNote(note, { text: text.trim() });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        title="Rotate left"
                        onClick={() =>
                          updateMapNote(note, {
                            rotation: (note.rotation || 0) - 15,
                          })
                        }
                      >
                        ↶
                      </button>
                      <button
                        title="Rotate right"
                        onClick={() =>
                          updateMapNote(note, {
                            rotation: (note.rotation || 0) + 15,
                          })
                        }
                      >
                        ↷
                      </button>
                      <button
                        title="Delete"
                        onClick={() => deleteMapNote(note)}
                      >
                        🗑
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
          {pointerTrail.map((point, index) => {
            const colour = pointerColour(point);
            return (
              <i
                key={point.id}
                className="pointer-trail"
                style={{
                  left: point.x,
                  top: point.y,
                  opacity: (index + 1) / pointerTrail.length,
                  background: colour,
                  boxShadow: `0 0 8px ${colour}`,
                }}
              />
            );
          })}
          {Object.values(livePointers).map((pointer) => {
            const colour = pointerColour(pointer);
            return (
              <div
                key={pointer.user_id}
                className="live-pointer"
                title={`${pointer.username}'s pointer`}
                style={
                  {
                    position: "absolute",
                    left: pointer.x - 9,
                    top: pointer.y - 9,
                    zIndex: 9,
                    pointerEvents: "none",
                    "--pointer-colour": colour,
                  } as React.CSSProperties
                }
              >
                <div
                  style={{
                    width: 18,
                    height: 18,
                    border: `3px solid ${colour}`,
                    borderRadius: "50%",
                    boxShadow: `0 0 12px ${colour}`,
                  }}
                />
              </div>
            );
          })}
          {/* Temporary reveal rectangle (DM only) */}
          {revealRect && (user.role === "dm" || user.role === "co_dm") && (
            <div
              style={{
                position: "absolute",
                left: Math.min(revealRect.start.x, revealRect.current.x),
                top: Math.min(revealRect.start.y, revealRect.current.y),
                width: Math.abs(revealRect.current.x - revealRect.start.x),
                height: Math.abs(revealRect.current.y - revealRect.start.y),
                background:
                  tool === "fog" ? "rgba(80,80,80,0.55)" : "rgba(0,255,0,0.2)",
                border: tool === "fog" ? "1px solid #ddd" : "1px solid #0f0",
                pointerEvents: "none",
                zIndex: 6,
              }}
            />
          )}
          {/* Tokens */}
          {tokens.map((token) => {
            // Determine if token is visible to player
            if (
              user.role === "player" &&
              token.visible === 0 &&
              token.owner_id !== user.id
            ) {
              return null;
            }
            const size = token.size;
            const tokenConditions = getConditions(token);
            const category =
              token.category || token.statblock?.category || "Creature";
            const categoryStyle: Record<
              string,
              { icon: string; color: string }
            > = {
              Undead: { icon: "☠", color: "#65566f" },
              Beast: { icon: "▲", color: "#3f704d" },
              Humanoid: { icon: "♟", color: "#416788" },
              Dragon: { icon: "✦", color: "#8f2525" },
              Fiend: { icon: "♦", color: "#762e35" },
              Construct: { icon: "⚙", color: "#67717a" },
              Elemental: { icon: "◈", color: "#a54c2c" },
              Fey: { icon: "❈", color: "#75549a" },
              Aberration: { icon: "◉", color: "#684c7e" },
              Giant: { icon: "▲", color: "#76523b" },
              Monstrosity: { icon: "✹", color: "#735c32" },
              Ooze: { icon: "●", color: "#648047" },
              Plant: { icon: "❧", color: "#477044" },
              Celestial: { icon: "☀", color: "#b38b35" },
              Creature: { icon: "◆", color: "#8c4f3d" },
            };
            const marker = categoryStyle[category] || categoryStyle.Creature;
            return (
              <div
                key={token.id}
                data-token-id={token.id}
                style={{
                  position: "absolute",
                  left: token.x - size / 2,
                  top: token.y - size / 2,
                  width: size,
                  height: size,
                  cursor: "pointer",
                  userSelect: "none",
                  borderRadius: "50%",
                  boxSizing: "border-box",
                  border: tokenConditions.length
                    ? "3px solid #ffb300"
                    : "2px solid rgba(255,255,255,0.7)",
                  background: "#5c6bc0",
                  overflow: "visible",
                  zIndex:
                    token.layer === "effect"
                      ? 6
                      : token.layer === "prop"
                        ? 5
                        : 8,
                  outline:
                    selectedTokenId === token.id ? "3px solid #ffd54f" : "none",
                  outlineOffset: 3,
                  transform: `rotate(${token.rotation || 0}deg)`,
                }}
                onMouseDown={handleTokenMouseDown(token) as any}
                title={
                  tokenConditions.length
                    ? `${token.name}: ${tokenConditions.join(", ")}`
                    : token.name
                }
              >
                {token.image ? (
                  <img
                    src={token.image_url || `/api/uploads/${token.image}`}
                    alt={token.name}
                    draggable={false}
                    style={{
                      width: "100%",
                      height: "100%",
                      borderRadius: "50%",
                      display: "block",
                    }}
                  />
                ) : (
                  <span
                    style={{
                      display: "flex",
                      width: "100%",
                      height: "100%",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "#fff",
                      background: marker.color,
                      borderRadius:
                        token.layer === "prop" || token.layer === "effect"
                          ? "12%"
                          : "50%",
                      fontWeight: 700,
                      fontSize: Math.max(14, size * 0.42),
                    }}
                    title={category}
                  >
                    {token.layer === "prop" || token.layer === "effect"
                      ? token.notes || marker.icon
                      : marker.icon}
                  </span>
                )}
                {tokenConditions.length > 0 && (
                  <span
                    style={{
                      position: "absolute",
                      right: -6,
                      top: -8,
                      minWidth: 18,
                      height: 18,
                      padding: "0 3px",
                      borderRadius: 9,
                      background: "#ffb300",
                      color: "#111",
                      fontSize: 11,
                      fontWeight: 700,
                      textAlign: "center",
                      lineHeight: "18px",
                    }}
                  >
                    {tokenConditions.length}
                  </span>
                )}
                <span className="token-label">
                  {token.name}
                  {token.owner_id && token.owner_username && (
                    <small>{token.owner_username}</small>
                  )}
                </span>
                {token.locked && <span className="token-lock">🔒</span>}
              </div>
            );
          })}
          {selectedToken && contextTokenId === selectedToken.id && (
            <div
              className="object-menu"
              style={{
                left: selectedToken.x,
                top: selectedToken.y - selectedToken.size / 2 - 12,
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button title="Duplicate" onClick={duplicateSelected}>
                ⧉
              </button>
              <button
                title={selectedToken.locked ? "Unlock" : "Lock"}
                onClick={() =>
                  updateSelected({ locked: !selectedToken.locked })
                }
              >
                {selectedToken.locked ? "🔓" : "🔒"}
              </button>
              <button
                title={
                  selectedToken.visible
                    ? "Hide from players"
                    : "Show to players"
                }
                onClick={() =>
                  updateSelected({ visible: selectedToken.visible ? 0 : 1 })
                }
              >
                {selectedToken.visible ? "◉" : "○"}
              </button>
              <button
                title="Rotate left"
                onClick={() =>
                  updateSelected({
                    rotation: (selectedToken.rotation || 0) - 45,
                  })
                }
              >
                ↶
              </button>
              <button
                title="Rotate right"
                onClick={() =>
                  updateSelected({
                    rotation: (selectedToken.rotation || 0) + 45,
                  })
                }
              >
                ↷
              </button>
              <button
                title="Delete"
                onClick={() => {
                  if (confirm(`Delete ${selectedToken.name}?`))
                    fetch(`/api/tokens/${selectedToken.id}`, {
                      method: "DELETE",
                      headers: { Authorization: `Bearer ${user.token}` },
                    }).then(() => {
                      setTokens((current) =>
                        current.filter(
                          (token) => token.id !== selectedToken.id,
                        ),
                      );
                      setSelectedTokenId(null);
                      setContextTokenId(null);
                    });
                }}
              >
                🗑
              </button>
            </div>
          )}
        </div>
        {/* Panning controls */}
        <div
          style={{
            position: "absolute",
            bottom: "3.5rem",
            left: "0.5rem",
            zIndex: 10,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "0.1rem",
          }}
        >
          <button
            onClick={() => panBy(0, -(mapInfo.grid_size * 5))}
            style={{ width: "1.5rem", height: "1.5rem" }}
          >
            ↑
          </button>
          <div style={{ display: "flex", gap: "0.1rem" }}>
            <button
              onClick={() => panBy(-(mapInfo.grid_size * 5), 0)}
              style={{ width: "1.5rem", height: "1.5rem" }}
            >
              ←
            </button>
            <button
              onClick={() => panBy(mapInfo.grid_size * 5, 0)}
              style={{ width: "1.5rem", height: "1.5rem" }}
            >
              →
            </button>
          </div>
          <button
            onClick={() => panBy(0, mapInfo.grid_size * 5)}
            style={{ width: "1.5rem", height: "1.5rem" }}
          >
            ↓
          </button>
        </div>
        {/* Tool palette */}
        {(user.role === "dm" || user.role === "co_dm") && (
          <div className="vtt-tool-rail">
            <button
              className={tool === "pan" ? "active" : ""}
              onClick={() => setTool("pan")}
              title="Drag the map"
            >
              <span>✋</span>Pan
            </button>
            <button
              className={tool === "token" ? "active" : ""}
              onClick={() => setTool("token")}
              title="Select or move a token"
            >
              <span>♟</span>Tokens
            </button>
            <button
              className={tool === "fog" ? "active" : ""}
              onClick={() => setTool("fog")}
              title="Draw an area of fog"
            >
              <span>☁</span>Add Fog
            </button>
            <button
              className={tool === "reveal" ? "active" : ""}
              onClick={() => setTool("reveal")}
              title="Reveal an area of fog"
            >
              <span>☀</span>Reveal
            </button>
            <button
              className={fogPreview ? "active" : ""}
              onClick={() => setFogPreview((value) => !value)}
              title="See the fog as players see it"
            >
              <span>◐</span>Preview
            </button>
            <button
              disabled={!fog.length}
              onClick={async () => {
                const last = fog[fog.length - 1];
                if (!last) return;
                const response = await fetch(`/api/maps/${mapId}/fog/hide`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${user.token}`,
                  },
                  body: JSON.stringify({ id: last.id }),
                });
                if (response.ok) setFog((current) => current.slice(0, -1));
              }}
              title="Undo last fog change"
              aria-label="Undo last fog change"
            >
              ↶
            </button>
            <button
              className={tool === "measure" ? "active" : ""}
              onClick={() => setTool("measure")}
              title="Drag to measure distance"
            >
              <span>↔</span>Measure
            </button>
            <button
              className={tool === "text" ? "active" : ""}
              onClick={() => setTool("text")}
              title="Place editable text on the map"
            >
              <span>T</span>Text
            </button>
            <button
              className={tool === "interior" ? "active" : ""}
              onClick={() => setTool("interior")}
              title="Draw overlapping rooms and corridors; walls are created only around their combined outside edge"
            >
              <span>□</span>Add Interior
            </button>
            <button
              className={tool === "door" ? "active" : ""}
              onClick={() => setTool("door")}
              title="Draw an openable door"
            >
              <span>▯</span>Door
            </button>
            <button
              className={tool === "spawn" ? "active" : ""}
              onClick={() => setTool("spawn")}
              title="Place the party spawn point"
            >
              <span>◎</span>Spawn
            </button>
            {tool === "measure" && measure.start && (
              <button
                className="danger"
                onClick={() => setMeasure({ start: null, end: null })}
                title="Clear measurement"
                aria-label="Clear measurement"
              >
                ×
              </button>
            )}
          </div>
        )}
        {user.role === "player" && (
          <div className="vtt-tool-rail player-tool-rail">
            <button
              className={tool === "pan" ? "active" : ""}
              onClick={() => setTool("pan")}
              title="Drag the map"
            >
              <span>✋</span>Pan
            </button>
            <button
              className={tool === "token" ? "active" : ""}
              onClick={() => setTool("token")}
              title="Move my token"
            >
              <span>♟</span>My Token
            </button>
            <button
              className={tool === "measure" ? "active" : ""}
              onClick={() => setTool("measure")}
              title="Drag to measure distance"
            >
              <span>↔</span>Measure
            </button>
            <button
              className={tool === "text" ? "active" : ""}
              onClick={() => setTool("text")}
              title="Place editable text on the map"
            >
              <span>T</span>Text
            </button>
            {tool === "measure" && measure.start && (
              <button
                className="danger"
                onClick={() => setMeasure({ start: null, end: null })}
                title="Clear measurement"
                aria-label="Clear measurement"
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>
      <div
        className="vtt-hud"
        style={{
          gridArea: "hud",
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 6,
          minWidth: 0,
        }}
      >
        {user.role === "dm" || user.role === "co_dm" ? (
          <section
            style={{
              border: "1px solid #444",
              borderRadius: 6,
              padding: "0.65rem",
              overflowY: "auto",
            }}
          >
            <h3 style={{ margin: "0 0 5px" }}>Monster HP Tracker</h3>
            {tokens
              .filter((token) => !token.owner_id)
              .map((token) => (
                <div
                  key={token.id}
                  onClick={() => setSelectedTokenId(token.id)}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr auto",
                    gap: 5,
                    alignItems: "center",
                    background: "#292e39",
                    padding: 5,
                    marginBottom: 4,
                    borderRadius: 4,
                    cursor: "pointer",
                  }}
                >
                  <span>
                    <strong>{token.name}</strong>
                    <br />
                    <small>AC {token.ac ?? "—"}</small>
                  </span>
                  <span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setMonsterHp(token, (token.hp || 0) - 1);
                      }}
                    >
                      −
                    </button>{" "}
                    <strong>{token.hp ?? 0} HP</strong>{" "}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setMonsterHp(token, (token.hp || 0) + 1);
                      }}
                    >
                      +
                    </button>
                  </span>
                </div>
              ))}
          </section>
        ) : (
          <section
            style={{
              border: "1px solid #444",
              borderRadius: 6,
              padding: "0.65rem",
              overflowY: "auto",
            }}
          >
            <h3 style={{ margin: "0 0 0.4rem" }}>Weapons / Attacks</h3>
            {character?.weapons.length ? (
              character.weapons.map((weapon, index) => {
                const damage = weaponDamage(weapon.damage);
                return (
                  <div
                    key={index}
                    style={{
                      padding: "0.35rem",
                      marginBottom: 4,
                      background: "#292e39",
                      borderRadius: 4,
                    }}
                  >
                    <strong>{weapon.name || "Unnamed weapon"}</strong>
                    <div style={{ display: "flex", gap: 4, marginTop: 3 }}>
                      <button
                        onClick={() =>
                          queueRoll(
                            `${weapon.name} attack`,
                            20,
                            weaponAttackModifier(weapon.attack),
                          )
                        }
                      >
                        Attack d20 {weapon.attack || "+0"}
                      </button>
                      <button
                        disabled={!damage}
                        onClick={() =>
                          damage &&
                          queueRoll(
                            `${weapon.name} damage`,
                            damage.sides,
                            damage.modifier,
                            damage.count,
                          )
                        }
                      >
                        Damage {weapon.damage || "-"}
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <small style={{ color: "#999" }}>
                Add weapons in the character sheet.
              </small>
            )}
          </section>
        )}
        <DiceTray
          request={rollRequest}
          onResult={handleRollResult}
          token={user.token}
          personalisation={personalisation}
          onPersonalisation={setPersonalisation}
        />
        <section
          style={{
            border: "1px solid #444",
            borderRadius: 6,
            padding: "0.65rem",
            overflowY: "auto",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <h3 style={{ margin: 0 }}>Initiative</h3>
            <span>Round {initiative.round}</span>
          </div>
          {initiative.order.map((id, index) => {
            const tok = tokens.find((t) => t.id === id);
            return tok ? (
              <div
                key={id}
                style={{
                  marginTop: 5,
                  padding: "0.4rem",
                  borderRadius: 5,
                  border:
                    index === initiative.current
                      ? "2px solid #ffd54f"
                      : "1px solid #444",
                  background:
                    index === initiative.current ? "#554a20" : "#292e39",
                  fontWeight: index === initiative.current ? 700 : 400,
                }}
              >
                {index + 1}. {tok.name}{" "}
                <strong style={{ float: "right" }}>
                  {initiative.scores?.[id] ?? tok.initiative ?? "—"}
                </strong>
              </div>
            ) : null;
          })}
          {(user.role === "dm" || user.role === "co_dm") && (
            <div
              style={{
                display: "flex",
                gap: 5,
                marginTop: 6,
                flexWrap: "wrap",
              }}
            >
              <button onClick={handleAddToken}>Upload Token</button>
              <button onClick={handleQuickMonster}>Quick Monster</button>
              <button
                onClick={() => {
                  const state = { ...initiative };
                  if (!state.order.length) return;
                  const next = (state.current + 1) % state.order.length;
                  state.current = next;
                  if (next === 0) state.round += 1;
                  setInitiative(state);
                  fetch(`/api/maps/${mapId}/initiative`, {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${user.token}`,
                    },
                    body: JSON.stringify(state),
                  });
                }}
              >
                Next Turn
              </button>
            </div>
          )}
        </section>
      </div>
      <div
        className="vtt-side"
        style={{
          gridArea: "side",
          display: "grid",
          gridTemplateRows: "minmax(0, 1.35fr) minmax(220px, 0.65fr)",
          gap: 6,
          minHeight: 0,
        }}
      >
        <div
          className={user.role === "dm" || user.role === "co_dm" ? "folio" : ""}
          style={{
            border: "1px solid #444",
            borderRadius: 6,
            overflowY: "auto",
            padding: user.role === "dm" || user.role === "co_dm" ? 10 : 0,
          }}
        >
          {user.role === "dm" || user.role === "co_dm" ? (
            <>
              <h3 style={{ marginTop: 0 }}>Open-Rules Bestiary</h3>
              {monsterPresetError && <p role="alert">{monsterPresetError}</p>}
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {Array.from(new Set(monsterPresets.map((p) => p.category)))
                  .sort()
                  .map((category) => (
                    <button
                      key={category}
                      onClick={() => setMonsterCategory(category)}
                      disabled={monsterCategory === category}
                    >
                      {category}
                    </button>
                  ))}
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 5,
                  marginTop: 7,
                }}
              >
                {monsterPresets
                  .filter((p) => p.category === monsterCategory)
                  .map((p) => (
                    <button
                      key={p.name}
                      onClick={() => addMonsterPreset(p)}
                      style={{ textAlign: "left", padding: 7 }}
                    >
                      <strong>{p.name}</strong>
                      <br />
                      <small>
                        HP {p.hp} · AC {p.ac}
                        <br />
                        {p.attack_name} {p.damage}
                      </small>
                    </button>
                  ))}
              </div>
              {selectedToken &&
                !selectedToken.owner_id &&
                (() => {
                  const stat = selectedToken.statblock || {};
                  const damage = weaponDamage(stat.damage || ""),
                    initiativeModifier = Number(stat.initiative_bonus) || 0;
                  return (
                    <section
                      style={{
                        marginTop: 10,
                        background: "#eadab7",
                        color: "#2c2119",
                        padding: 8,
                        borderRadius: 6,
                        border: "1px solid #9d7b3e",
                      }}
                    >
                      <h3 style={{ margin: "0 0 5px" }}>
                        {selectedToken.name}
                      </h3>
                      <p style={{ margin: 3 }}>
                        HP <strong>{selectedToken.hp}</strong> · AC{" "}
                        <strong>{selectedToken.ac}</strong> · Speed{" "}
                        <strong>{stat.speed || 30} ft</strong>
                      </p>
                      <p style={{ margin: 3 }}>
                        <strong>{stat.attack_name || "Attack"}</strong> · +
                        {stat.attack_bonus || 0} · {stat.damage || "—"}
                      </p>
                      <button
                        onClick={() =>
                          queueRoll(
                            `${selectedToken.name} ${stat.attack_name || "attack"}`,
                            20,
                            stat.attack_bonus || 0,
                          )
                        }
                      >
                        Attack
                      </button>
                      {damage && (
                        <button
                          onClick={() =>
                            queueRoll(
                              `${selectedToken.name} damage`,
                              damage.sides,
                              damage.modifier,
                              damage.count,
                            )
                          }
                        >
                          Damage
                        </button>
                      )}
                      <button
                        onClick={() =>
                          queueInitiative(selectedToken, initiativeModifier)
                        }
                      >
                        Initiative {initiativeModifier >= 0 ? "+" : ""}
                        {initiativeModifier}
                      </button>
                    </section>
                  );
                })()}
            </>
          ) : (
            <CharacterPanel
              user={user}
              onChange={setCharacter}
              onRoll={queueRoll}
              onCast={castSpell}
              externalCharacter={character}
            />
          )}
        </div>
        <div
          style={{
            border: "1px solid #444",
            borderRadius: 6,
            overflow: "hidden",
          }}
        >
          <SpellSearch
            character={character}
            onRoll={queueRoll}
            onCast={castSpell}
            onLearn={(spell) => {
              if (!character || character.known_spells.includes(spell.name))
                return;
              persistCharacter({
                ...character,
                known_spells: [...character.known_spells, spell.name],
              });
            }}
          />
        </div>
      </div>
      {/* Legacy inspector retained while its remaining controls are migrated. */}
      <div style={{ display: "none" }}>
        {/* DM-only button to add tokens */}
        {(user.role === "dm" || user.role === "co_dm") && (
          <button
            onClick={handleAddToken}
            style={{
              marginBottom: "0.5rem",
              width: "100%",
              background: "#3f51b5",
              color: "#fff",
              border: "none",
              padding: "0.5rem 0.75rem",
              borderRadius: "0.25rem",
            }}
          >
            Add Token
          </button>
        )}
        <h3>Combat Tracker</h3>
        <p>Round: {initiative.round}</p>
        <ol>
          {initiative.order.map((id, index) => {
            const tok = tokens.find((t) => t.id === id);
            return tok ? (
              <li
                key={id}
                style={{
                  fontWeight: index === initiative.current ? "bold" : "normal",
                }}
              >
                {tok.name}
              </li>
            ) : null;
          })}
        </ol>
        {(user.role === "dm" || user.role === "co_dm") && (
          <button
            onClick={() => {
              const state = { ...initiative };
              if (state.order.length === 0) return;
              const next = (state.current + 1) % state.order.length;
              state.current = next;
              if (next === 0) state.round += 1;
              setInitiative(state);
              fetch(`/api/maps/${mapId}/initiative`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${user.token}`,
                },
                body: JSON.stringify(state),
              }).catch((err) => console.error(err));
            }}
            style={{ marginTop: "0.5rem" }}
          >
            Next Turn
          </button>
        )}
        {selectedToken && (
          <div style={{ marginTop: "1rem" }}>
            <h4>Selected: {selectedToken.name}</h4>
            <label>
              HP:
              <input
                type="number"
                value={selectedToken.hp || 0}
                onChange={(e) =>
                  updateTokenField("hp", parseInt(e.target.value, 10))
                }
                style={{ width: "80px" }}
              />
            </label>
            <br />
            <label>
              AC:
              <input
                type="number"
                value={selectedToken.ac || 0}
                onChange={(e) =>
                  updateTokenField("ac", parseInt(e.target.value, 10))
                }
                style={{ width: "80px" }}
              />
            </label>
            <br />
            <label>
              Initiative:
              <input
                type="number"
                value={selectedToken.initiative || 0}
                onChange={(e) =>
                  updateTokenField("initiative", parseInt(e.target.value, 10))
                }
                style={{ width: "80px" }}
              />
            </label>
            <br />
            <label>
              Notes:
              <textarea
                value={selectedToken.notes || ""}
                onChange={(e) => updateTokenField("notes", e.target.value)}
                style={{ width: "100%", height: "60px" }}
              />
            </label>
            <div style={{ marginTop: "0.75rem" }}>
              <strong>Conditions</strong>
              <select
                value=""
                onChange={(e) => {
                  const value = e.target.value;
                  if (!value) return;
                  const current = getConditions(selectedToken);
                  if (!current.includes(value))
                    setTokenConditions([...current, value]);
                }}
                style={{ width: "100%", marginTop: "0.35rem" }}
              >
                <option value="">Add condition…</option>
                {conditionOptions
                  .filter((c) => !getConditions(selectedToken).includes(c))
                  .map((condition) => (
                    <option key={condition} value={condition}>
                      {condition}
                    </option>
                  ))}
              </select>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.3rem",
                  marginTop: "0.5rem",
                }}
              >
                {getConditions(selectedToken).map((condition) => (
                  <button
                    key={condition}
                    title={`Remove ${condition}`}
                    onClick={() =>
                      setTokenConditions(
                        getConditions(selectedToken).filter(
                          (c) => c !== condition,
                        ),
                      )
                    }
                    style={{
                      background: "#6d4c41",
                      color: "#fff",
                      border: 0,
                      borderRadius: 12,
                      padding: "0.2rem 0.5rem",
                    }}
                  >
                    {condition} ×
                  </button>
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
