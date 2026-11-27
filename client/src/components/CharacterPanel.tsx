import React, { useEffect, useRef, useState } from "react";
import { User } from "../App";
import {
  defaultSpellSlots,
  parseDice,
  SPELLS,
  Spell,
  SpellSlots,
} from "../spellCatalog";
import LevelUpPage from "./LevelUpPage";
import NewCharacterPage from "./NewCharacterPage";
import FeatChoices from "./FeatChoices";
import SubclassChange from "./SubclassChange";
import {subclassSkillRank,subclassCheckBonus,subclassSpellSources,subclassSpellBonus} from "../subclassSheet";
import "../subclass-change.css";
import {
  ClassName,
  FIGHTING_STYLE_DESCRIPTIONS,
  SUBCLASSES,
  featureDescription,
  featuresFor,
  specialResourcesFor,
  subclassFeatures,
  arcaneTricksterSpellcasting,
  eldritchKnightSpellcasting,
} from "../levelUpRules";

export interface Weapon {
  name: string;
  attack: string;
  damage: string;
}
export interface CharacterData {
  user_id: number;
  name: string;
  class_level: string;
  hp_current: number;
  hp_max: number;
  hp_temp?: number;
  ac: number;
  speed: number;
  character_class: string;
  level: number;
  level_grants: number;
  subclass_change_grants?: number;
  subclass_change_pending?: {class_name:string;subclass:string;choices:Record<string,string[]>;mode:string};
  subclass_effects?: Record<string,any>;
  spell_sources?: Record<string,string[]>;
  subclass?: string;
  class_levels?: Record<string, number>;
  subclasses?: Record<string, string>;
  feats?: string[];
  level_history?: Array<{
    total_level: number;
    class_name: string;
    class_level: number;
    subclass?: string;
    feat?: string;
    at: number;
  }>;
  initiative_bonus?: number;
  class_choices?: Record<string, any>;
  proficiency_bonus?: number;
  skill_proficiencies?: Record<string, number>;
  species?: string;
  background?: string;
  origin_traits?: Array<{ name: string; description: string; source: string }>;
  abilities: Record<string, number>;
  skills: Record<string, number>;
  inventory: string[];
  weapons: Weapon[];
  coins: Record<string, number>;
  known_spells: string[];
  spell_attack_bonus: number;
  spell_save_dc: number;
  spell_slots: SpellSlots;
  notes: string;
  feat_choices?: Record<
    string,
    { list: string; ability: string; cantrips: string[]; spell: string }
  >;
  feat_spells?: Record<
    string,
    { feat: string; ability: string; level: number }
  >;
  feat_bonuses?: { hp: number; initiative: number; speed: number };
  feat_grants?: Record<
    string,
    {
      id: string;
      status: "pending" | "complete";
      ability?: string;
      granted_at: number;
      completed_at?: number;
    }
  >;
  feat_effects?: Record<string, Record<string, unknown>>;
  armor_training?: string[];
  saving_throw_proficiencies?: Record<string, number>;
  pdf_import_report?: {
    fields_found: number;
    checkboxes_found: number;
    spells_found: number;
    inventory_lines: number;
    warnings: string[];
  };
  resources?: Record<
    string,
    {
      current: number;
      max: number;
      label: string;
      die?: string;
      recovery: string;
    }
  >;
}

interface Props {
  user: User;
  onChange: (character: CharacterData) => void;
  onRoll: (
    label: string,
    sides: number,
    modifier: number,
    count?: number,
  ) => void;
  onCast: (spell: Spell, rollAttack?: boolean, subclassClass?:string) => void;
  onInitiative?: (modifier: number) => void;
  externalCharacter?: CharacterData | null;
}
const inputStyle: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: "#161a22",
  color: "#fff",
  border: "1px solid #495164",
  borderRadius: 4,
  padding: "0.35rem",
};
const SKILL_LABELS: Record<string, string> = {
  acrobatics: "Acrobatics",
  animal_handling: "Animal Handling",
  arcana: "Arcana",
  athletics: "Athletics",
  deception: "Deception",
  history: "History",
  insight: "Insight",
  intimidation: "Intimidation",
  investigation: "Investigation",
  medicine: "Medicine",
  nature: "Nature",
  perception: "Perception",
  performance: "Performance",
  persuasion: "Persuasion",
  religion: "Religion",
  sleight_of_hand: "Sleight of Hand",
  stealth: "Stealth",
  survival: "Survival",
};
const SKILL_ABILITIES: Record<string, string> = {
  acrobatics: "dex",
  animal_handling: "wis",
  arcana: "int",
  athletics: "str",
  deception: "cha",
  history: "int",
  insight: "wis",
  intimidation: "cha",
  investigation: "int",
  medicine: "wis",
  nature: "int",
  perception: "wis",
  performance: "cha",
  persuasion: "cha",
  religion: "int",
  sleight_of_hand: "dex",
  stealth: "dex",
  survival: "wis",
};
const CHARACTER_CLASSES = [
  "Barbarian",
  "Bard",
  "Cleric",
  "Druid",
  "Fighter",
  "Monk",
  "Paladin",
  "Ranger",
  "Rogue",
  "Sorcerer",
  "Warlock",
  "Wizard",
];
const DERIVED_RESOURCE_KEYS = new Set(
  CHARACTER_CLASSES.flatMap((className) => [
    ...specialResourcesFor({ [className]: 20 }, {}).map((item) => item.key),
    ...(SUBCLASSES[className as ClassName] || []).flatMap((subclass) =>
      specialResourcesFor(
        { [className]: 20 },
        { [className]: subclass },
      ).map((item) => item.key),
    ),
  ]),
);

const CharacterPanel: React.FC<Props> = ({
  user,
  onChange,
  onRoll,
  onCast,
  onInitiative = (modifier: number) => onRoll("Initiative", 20, modifier),
  externalCharacter,
}) => {
  const [character, setCharacter] = useState<CharacterData | null>(null);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState<1 | 2 | 3 | 4>(1);
  const [levelUpOpen, setLevelUpOpen] = useState(false);
  const [subclassChangeOpen, setSubclassChangeOpen] = useState(false);
  const [configureSubclass,setConfigureSubclass]=useState<string|undefined>();
  const [newCharacterOpen, setNewCharacterOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [tokenProfile, setTokenProfile] = useState({
    name: user.username,
    vision_range: 30,
    imageData: "",
  });
  const [pdfPreview, setPdfPreview] = useState<{
    pdfData: string;
    character: CharacterData;
  } | null>(null);
  const [pdfSections, setPdfSections] = useState<Record<string, boolean>>({
    identity: true,
    abilities: true,
    combat: true,
    proficiencies: true,
    coins: true,
    inventory: true,
    spells: true,
    story: true,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const acceptCharacter = (data: CharacterData) => {
    const normalized = {
      ...data,
      skills: data.skills || {},
      coins: data.coins || { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
      known_spells: data.known_spells || [],
      spell_attack_bonus: data.spell_attack_bonus || 0,
      spell_save_dc: data.spell_save_dc || 0,
      spell_slots:
        data.spell_slots && Object.keys(data.spell_slots).length
          ? data.spell_slots
          : defaultSpellSlots(data.class_level),
      notes: data.notes || "",
      inventory: data.inventory || [],
      weapons: data.weapons || [],
    };
    normalized.level =
      Number(data.level) ||
      Number((String(data.class_level || "").match(/\d+/) || ["0"])[0]);
    normalized.character_class =
      data.character_class ||
      String(data.class_level || "")
        .replace(/\d+/g, "")
        .trim();
    normalized.level_grants = Number(data.level_grants) || 0;
    normalized.class_levels = data.class_levels || {
      [normalized.character_class]: normalized.level,
    };
    normalized.subclasses = data.subclasses || {};
    normalized.feats = data.feats || [];
    normalized.level_history = data.level_history || [];
    normalized.initiative_bonus = data.initiative_bonus ?? 0;
    normalized.class_choices = data.class_choices || {};
    normalized.proficiency_bonus =
      Number(data.proficiency_bonus) ||
      2 + Math.floor(Math.max(0, normalized.level - 1) / 4);
    const suppliedRanks = data.skill_proficiencies || {};
    normalized.skill_proficiencies = Object.fromEntries(
      Object.keys(SKILL_LABELS).map((key) => {
        if (Object.prototype.hasOwnProperty.call(suppliedRanks, key))
          return [
            key,
            Math.max(0, Math.min(2, Number(suppliedRanks[key]) || 0)),
          ];
        const abilityModifier = Math.floor(
            ((normalized.abilities[SKILL_ABILITIES[key]] ?? 10) - 10) / 2,
          ),
          legacyTotal = Number(data.skills?.[key]),
          difference = legacyTotal - abilityModifier,
          rank =
            Number.isFinite(legacyTotal) &&
            (difference === normalized.proficiency_bonus ||
              difference === Number(normalized.proficiency_bonus) * 2)
              ? difference / Number(normalized.proficiency_bonus)
              : 0;
        return [key, rank];
      }),
    );
    normalized.skills = Object.fromEntries(
      Object.keys(SKILL_LABELS).map((key) => [
        key,
        Math.floor(
          ((normalized.abilities[SKILL_ABILITIES[key]] ?? 10) - 10) / 2,
        ) +
          Number(normalized.proficiency_bonus) *
            Math.max(Number(normalized.skill_proficiencies?.[key] || 0),subclassSkillRank(normalized,key)) + subclassCheckBonus(normalized,SKILL_ABILITIES[key]),
      ]),
    );
    const previousResources = data.resources || {},
      classResources = specialResourcesFor(
        normalized.class_levels,
        Object.fromEntries(Object.entries(normalized.subclasses||{}).filter(([name])=>!normalized.subclass_effects?.[name])),
      );
    normalized.resources = {
      ...Object.fromEntries(
        Object.entries(previousResources).filter(
          () => true,
        ),
      ),
      ...Object.fromEntries(
        classResources.map((resource) => [
          resource.key,
          {
            ...resource,
            current: Math.min(
              resource.max,
              previousResources[resource.key]?.current ?? resource.max,
            ),
          },
        ]),
      ),
    };
    setCharacter(normalized);
    onChange(normalized);
  };
  useEffect(() => {
    fetch(`/api/characters/${user.id}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Character sheet could not be loaded");
        return response.json();
      })
      .then(acceptCharacter)
      .catch((error) => setStatus(error.message));
  }, [user.id, user.token]);
  useEffect(() => {
    if (externalCharacter && externalCharacter !== character)
      setCharacter(externalCharacter);
  }, [externalCharacter]);
  const update = (changes: Partial<CharacterData>, persist = false) => {
    setCharacter((current) => {
      if (!current) return current;
      const next = { ...current, ...changes };
      onChange(next);
      if (persist)
        fetch(`/api/characters/${user.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify(next),
        });
      return next;
    });
  };
  const save = async () => {
    if (!character) return false;
    setStatus("Saving...");
    const response = await fetch(`/api/characters/${user.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify(character),
    });
    const result=await response.json();
    if(response.ok)acceptCharacter(result);
    setStatus(response.ok ? "Saved" : result.message||"Save failed");
    return response.ok;
  };
  const importPdf = (file: File) => {
    const reader = new FileReader();
    reader.onload = async (event) => {
      const pdfData = String(event.target?.result || "");
      setStatus("Reading PDF without changing your character…");
      const response = await fetch(`/api/characters/${user.id}/import-pdf`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({ pdfData, preview: true }),
      });
      if (response.ok) {
        const imported = await response.json();
        setPdfSections({
          identity: true,
          abilities: true,
          combat: true,
          proficiencies: true,
          coins: true,
          inventory: true,
          spells: true,
          story: true,
        });
        setPdfPreview({ pdfData, character: imported });
        setStatus("Review the import before saving");
      } else {
        const body = await response.json().catch(() => ({}));
        setStatus(body.message || "PDF import failed");
      }
    };
    reader.readAsDataURL(file);
  };
  const commitPdf = async () => {
    if (!pdfPreview) return;
    const candidate = pdfPreview.character;
    const missingSubclass = Object.entries(candidate.class_levels || {}).find(
      ([name, level]) => Number(level) >= 3 && !candidate.subclasses?.[name],
    );
    if (missingSubclass) {
      setStatus(`Choose a subclass for ${missingSubclass[0]} before importing`);
      return;
    }
    setStatus("Saving reviewed PDF…");
    const response = await fetch(`/api/characters/${user.id}/import-pdf`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        pdfData: pdfPreview.pdfData,
        import_sections: Object.keys(pdfSections).filter(
          (key) => pdfSections[key],
        ),
        overrides: {
          name: candidate.name,
          character_class: candidate.character_class,
          level: candidate.level,
          class_levels: candidate.class_levels,
          subclasses: candidate.subclasses,
          species: candidate.species,
          background: candidate.background,
          abilities: candidate.abilities,
          hp_current: candidate.hp_current,
          hp_max: candidate.hp_max,
          hp_temp: candidate.hp_temp,
          ac: candidate.ac,
          speed: candidate.speed,
          coins: candidate.coins,
          known_spells: candidate.known_spells,
          inventory: candidate.inventory,
          notes: candidate.notes,
        },
      }),
    });
    if (!response.ok) {
      setStatus(
        (await response.json().catch(() => ({}))).message ||
          "PDF import failed",
      );
      return;
    }
    const imported = await response.json();
    acceptCharacter(imported);
    setPdfPreview(null);
    const report = imported.pdf_import_report;
    setStatus(
      `PDF imported: ${report?.fields_found || 0} fields, ${report?.spells_found || 0} spells and ${report?.inventory_lines || 0} inventory lines`,
    );
  };
  const refreshCharacter = async () => {
    setStatus("Refreshing character…");
    const response = await fetch(`/api/characters/${user.id}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    if (!response.ok) {
      setStatus("Character refresh failed");
      return;
    }
    acceptCharacter(await response.json());
    setStatus("Character refreshed — grants and choices are up to date");
  };
  const updateImportedClass = (
    oldName: string,
    newName: string,
    nextLevel: number,
  ) => {
    if (!pdfPreview) return;
    const classLevels = { ...(pdfPreview.character.class_levels || {}) };
    const subclasses = { ...(pdfPreview.character.subclasses || {}) };
    if (oldName !== newName) {
      delete classLevels[oldName];
      delete subclasses[oldName];
    }
    classLevels[newName] = Math.max(0, Math.min(20, nextLevel));
    if (classLevels[newName] < 3) delete subclasses[newName];
    const total = Object.values(classLevels).reduce(
      (sum, value) => sum + Number(value),
      0,
    );
    setPdfPreview({
      ...pdfPreview,
      character: {
        ...pdfPreview.character,
        character_class: Object.keys(classLevels)[0] || "",
        class_levels: classLevels,
        subclasses,
        level: total,
      },
    });
  };
  if (!character)
    return (
      <section style={{ padding: "0.75rem" }}>
        {status || "Loading character..."}
      </section>
    );
  if (newCharacterOpen)
    return (
      <NewCharacterPage
        onCancel={() => setNewCharacterOpen(false)}
        onComplete={async (next) => {
          const response = await fetch(`/api/characters/${user.id}`, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${user.token}`,
            },
            body: JSON.stringify(next),
          });
          if (!response.ok) return false;
          acceptCharacter(await response.json());
          setNewCharacterOpen(false);
          setStatus("New character created");
          return true;
        }}
      />
    );
  if (levelUpOpen)
    return (
      <LevelUpPage
        character={character}
        onCancel={() => setLevelUpOpen(false)}
        onComplete={async (next) => {
          const response = await fetch(`/api/characters/${user.id}`, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${user.token}`,
            },
            body: JSON.stringify({
              ...next,
              level_grants: character.level_grants,
            }),
          });
          if (!response.ok) {
            setStatus(
              (await response.json().catch(() => ({}))).message ||
                "Level-up failed",
            );
            return false;
          }
          acceptCharacter(await response.json());
          setLevelUpOpen(false);
          setStatus("Level-up applied");
          return true;
        }}
      />
    );
  const recordedChoices = (className: ClassName, level: number) => {
    const result: { name: string; description: string }[] = [];
    if (className === "Ranger") {
      const enemyIndex = [1, 6, 14].indexOf(level),
        terrainIndex = [1, 6, 10].indexOf(level);
      const enemy = character.class_choices?.favored_enemies?.[enemyIndex],
        terrain = character.class_choices?.favored_terrains?.[terrainIndex];
      if (enemy)
        result.push({
          name: "Favored Enemy: " + enemy,
          description:
            "You have advantage on Wisdom (Survival) checks to track " +
            enemy.toLowerCase() +
            " and on Intelligence checks to recall information about them. Any language granted with this selection is also retained.",
        });
      if (terrain)
        result.push({
          name: "Favored Terrain: " + terrain,
          description:
            "When travelling for an hour or more in " +
            terrain.toLowerCase() +
            ", your group gains your Natural Explorer benefits for navigation, difficult terrain, awareness, foraging and tracking.",
        });
    }
    if (featuresFor(className, level).includes("Fighting Style")) {
      const styleEntry = (character.class_choices?.fighting_styles || []).find(
        (value: string) => value.startsWith(className + ": "),
      );
      const style = styleEntry?.split(": ").slice(1).join(": ");
      if (style)
        result.push({
          name: "Fighting Style: " + style,
          description:
            FIGHTING_STYLE_DESCRIPTIONS[style] ||
            "Your selected Fighting Style applies whenever its requirements are met.",
        });
    }
    return result;
  };
  const featureGroups = Object.entries(
    character.class_levels || { [character.character_class]: character.level },
  )
    .flatMap(([className, classLevel]) =>
      Array.from({ length: Number(classLevel) || 0 }, (_, index) => {
        const level = index + 1,
          typedClass = className as ClassName,
          subclass =
            character.subclasses?.[className] ||
            (className === character.character_class
              ? character.subclass
              : "") ||
            "";
        return {
          className: typedClass,
          level,
          features: [
            ...featuresFor(typedClass, level).map((name) => ({
              name,
              description: featureDescription(name, typedClass, level),
            })),
            ...recordedChoices(typedClass, level),
          ],
          subclassFeatures: character.subclass_effects?.[className]?.features.filter((f:any)=>f.level===level) || subclassFeatures(typedClass, subclass, level),
        };
      }),
    )
    .filter((group) => group.features.length || group.subclassFeatures.length);
  const classEntries = Object.entries(character.class_levels || {}).filter(
    ([, level]) => Number(level) > 0,
  );
  const specialResources = Object.entries(character.resources || {});

  return (
    <section
      className="character-folio"
      style={{
        padding: "0.75rem",
        overflowY: "auto",
        height: "100%",
        boxSizing: "border-box",
      }}
    >
      {pdfPreview && (
        <div className="pdf-review-backdrop">
          <section className="pdf-review folio">
            <header>
              <div>
                <h2>Review PDF import</h2>
                <p>
                  Nothing has been changed yet. Choose what to import and freely
                  correct custom character details.
                </p>
              </div>
              <button
                onClick={() => {
                  setPdfPreview(null);
                  setStatus("PDF import cancelled");
                }}
              >
                Cancel
              </button>
            </header>
            <div className="pdf-review__report">
              <strong>
                {pdfPreview.character.pdf_import_report?.fields_found || 0}{" "}
                populated fields
              </strong>
              <span>
                {pdfPreview.character.pdf_import_report?.checkboxes_found || 0}{" "}
                selected proficiencies
              </span>
              <span>
                {pdfPreview.character.known_spells?.length || 0} spells
              </span>
              <span>
                {pdfPreview.character.inventory?.length || 0} inventory lines
              </span>
            </div>
            <div className="pdf-review__sections">
              {Object.entries({
                identity: "Identity & custom background",
                abilities: "Ability scores",
                combat: "HP, AC & combat",
                proficiencies: "Skills & proficiencies",
                coins: "Coins & gold",
                inventory: "Inventory",
                spells: "Spells & slots",
                story: "Story, traits & notes",
              }).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={pdfSections[key]}
                    onChange={(event) =>
                      setPdfSections({
                        ...pdfSections,
                        [key]: event.target.checked,
                      })
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            {Boolean(
              pdfPreview.character.pdf_import_report?.warnings?.length,
            ) && (
              <div className="pdf-review__warnings">
                <strong>Needs review</strong>
                {pdfPreview.character.pdf_import_report!.warnings.map(
                  (warning, index) => (
                    <p key={index}>{warning}</p>
                  ),
                )}
              </div>
            )}
            <div className="pdf-review__grid">
              <label>
                Character name
                <input
                  value={pdfPreview.character.name || ""}
                  onChange={(event) =>
                    setPdfPreview({
                      ...pdfPreview,
                      character: {
                        ...pdfPreview.character,
                        name: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <div className="pdf-review__class-editor">
                <strong>Classes and subclasses</strong>
                {Object.entries(
                  pdfPreview.character.class_levels || {
                    [pdfPreview.character.character_class || "Fighter"]:
                      pdfPreview.character.level || 1,
                  },
                ).map(([className, classLevel]) => (
                  <div className="pdf-review__class-row" key={className}>
                    <label>
                      Class
                      <select
                        value={className}
                        onChange={(event) =>
                          updateImportedClass(
                            className,
                            event.target.value,
                            Number(classLevel),
                          )
                        }
                      >
                        {CHARACTER_CLASSES.map((name) => (
                          <option
                            key={name}
                            disabled={
                              name !== className &&
                              Boolean(pdfPreview.character.class_levels?.[name])
                            }
                          >
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Class level
                      <input
                        type="number"
                        min="1"
                        max="20"
                        value={classLevel}
                        onChange={(event) =>
                          updateImportedClass(
                            className,
                            className,
                            Number(event.target.value),
                          )
                        }
                      />
                    </label>
                    <label>
                      Subclass
                      <select
                        value={
                          pdfPreview.character.subclasses?.[className] || ""
                        }
                        disabled={Number(classLevel) < 3}
                        onChange={(event) =>
                          setPdfPreview({
                            ...pdfPreview,
                            character: {
                              ...pdfPreview.character,
                              subclasses: {
                                ...(pdfPreview.character.subclasses || {}),
                                [className]: event.target.value,
                              },
                            },
                          })
                        }
                      >
                        <option value="">
                          {Number(classLevel) < 3
                            ? "Available at level 3"
                            : "Choose subclass…"}
                        </option>
                        {(SUBCLASSES[className as ClassName] || []).map(
                          (name) => (
                            <option key={name}>{name}</option>
                          ),
                        )}
                      </select>
                    </label>
                    {Object.keys(pdfPreview.character.class_levels || {})
                      .length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const classLevels = {
                            ...(pdfPreview.character.class_levels || {}),
                          };
                          const subclasses = {
                            ...(pdfPreview.character.subclasses || {}),
                          };
                          delete classLevels[className];
                          delete subclasses[className];
                          const first = Object.keys(classLevels)[0] || "";
                          setPdfPreview({
                            ...pdfPreview,
                            character: {
                              ...pdfPreview.character,
                              class_levels: classLevels,
                              subclasses,
                              character_class: first,
                              level: Object.values(classLevels).reduce(
                                (sum, value) => sum + Number(value),
                                0,
                              ),
                            },
                          });
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const existing = pdfPreview.character.class_levels || {};
                    const nextClass = CHARACTER_CLASSES.find(
                      (name) => !existing[name],
                    );
                    if (nextClass) updateImportedClass(nextClass, nextClass, 1);
                  }}
                >
                  Add another class
                </button>
                <small>
                  Total character level: {pdfPreview.character.level}
                </small>
              </div>
              <label>
                Species
                <input
                  value={pdfPreview.character.species || ""}
                  onChange={(event) =>
                    setPdfPreview({
                      ...pdfPreview,
                      character: {
                        ...pdfPreview.character,
                        species: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <label>
                Background
                <input
                  value={pdfPreview.character.background || ""}
                  onChange={(event) =>
                    setPdfPreview({
                      ...pdfPreview,
                      character: {
                        ...pdfPreview.character,
                        background: event.target.value,
                      },
                    })
                  }
                />
              </label>
            </div>
            <h3>Ability scores</h3>
            <div className="pdf-review__stats">
              {["str", "dex", "con", "int", "wis", "cha"].map((key) => (
                <label key={key}>
                  {key.toUpperCase()}
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={pdfPreview.character.abilities?.[key] ?? 10}
                    onChange={(event) =>
                      setPdfPreview({
                        ...pdfPreview,
                        character: {
                          ...pdfPreview.character,
                          abilities: {
                            ...pdfPreview.character.abilities,
                            [key]: Number(event.target.value),
                          },
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <h3>Combat values</h3>
            <div className="pdf-review__stats">
              {(
                [
                  ["Current HP", "hp_current"],
                  ["Maximum HP", "hp_max"],
                  ["Temporary HP", "hp_temp"],
                  ["Armour Class", "ac"],
                  ["Speed", "speed"],
                ] as const
              ).map(([label, key]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min="0"
                    value={pdfPreview.character[key] ?? 0}
                    onChange={(event) =>
                      setPdfPreview({
                        ...pdfPreview,
                        character: {
                          ...pdfPreview.character,
                          [key]: Number(event.target.value),
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <h3>Coins</h3>
            <div className="pdf-review__stats">
              {["cp", "sp", "ep", "gp", "pp"].map((key) => (
                <label key={key}>
                  {key.toUpperCase()}
                  <input
                    type="number"
                    min="0"
                    value={pdfPreview.character.coins?.[key] ?? 0}
                    onChange={(event) =>
                      setPdfPreview({
                        ...pdfPreview,
                        character: {
                          ...pdfPreview.character,
                          coins: {
                            ...pdfPreview.character.coins,
                            [key]: Number(event.target.value),
                          },
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <label>
              Known spells — one per line
              <textarea
                rows={7}
                value={(pdfPreview.character.known_spells || []).join("\n")}
                onChange={(event) =>
                  setPdfPreview({
                    ...pdfPreview,
                    character: {
                      ...pdfPreview.character,
                      known_spells: event.target.value
                        .split(/\r?\n/)
                        .map((value) => value.trim())
                        .filter(Boolean),
                    },
                  })
                }
              />
            </label>
            <label>
              Inventory — one item per line
              <textarea
                rows={6}
                value={(pdfPreview.character.inventory || []).join("\n")}
                onChange={(event) =>
                  setPdfPreview({
                    ...pdfPreview,
                    character: {
                      ...pdfPreview.character,
                      inventory: event.target.value
                        .split(/\r?\n/)
                        .map((value) => value.trim())
                        .filter(Boolean),
                    },
                  })
                }
              />
            </label>
            <label>
              Imported notes
              <textarea
                rows={6}
                value={pdfPreview.character.notes || ""}
                onChange={(event) =>
                  setPdfPreview({
                    ...pdfPreview,
                    character: {
                      ...pdfPreview.character,
                      notes: event.target.value,
                    },
                  })
                }
              />
            </label>
            <footer>
              <button
                onClick={() => {
                  setPdfPreview(null);
                  setStatus("PDF import cancelled");
                }}
              >
                Discard preview
              </button>
              <button onClick={commitPdf}>Confirm and import</button>
            </footer>
          </section>
        </div>
      )}
      {subclassChangeOpen && <SubclassChange character={character} user={user} configureClass={configureSubclass} onClose={()=>{setSubclassChangeOpen(false);setConfigureSubclass(undefined)}} onComplete={next=>{acceptCharacter(next);setStatus('Character saved')}}/>}
      <div
        style={{
          display: "flex",
          gap: 5,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <h3 style={{ margin: "0 auto 0 0" }}>Character Sheet</h3>
        <button
          onClick={() => {
            if (
              character.level > 0 &&
              !confirm(
                "Creating a new character will replace this character sheet when you finish the builder. Continue?",
              )
            )
              return;
            setNewCharacterOpen(true);
          }}
        >
          Create New Character
        </button>
        <button onClick={() => fileInputRef.current?.click()}>
          Import PDF
        </button>
        <button
          onClick={refreshCharacter}
          title="Reload DM-granted levels, feats and pending choices"
        >
          ↻ Refresh Character
        </button>
        {Object.entries(character.subclass_effects||{}).map(([name,effect])=><button key={name} onClick={()=>{setConfigureSubclass(name);setSubclassChangeOpen(true)}}>{effect.requirements.some((r:any)=>(effect.choices[r.id]||[]).length!==r.count)?'Complete':'Review'} {name} subclass choices</button>)}
        {(character.subclass_change_grants || 0) > 0 && (
          <button
            onClick={() => {
              setConfigureSubclass(undefined);
              setSubclassChangeOpen(true);
            }}
          >
            Change Subclass ({character.subclass_change_grants} available)
          </button>
        )}
        <input
          ref={fileInputRef}
          hidden
          type="file"
          accept="application/pdf"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) importPdf(file);
            e.target.value = "";
          }}
        />
        <button onClick={() => setNotesOpen(true)}>Notes</button>
        <button
          onClick={async () => {
            const response = await fetch(`/api/token-profiles/${user.id}`, {
              headers: { Authorization: `Bearer ${user.token}` },
            });
            if (response.ok)
              setTokenProfile({ ...(await response.json()), imageData: "" });
            setTokenOpen(true);
          }}
        >
          My Token
        </button>
        <button onClick={save}>Save</button>
      </div>
      <div style={{ marginTop: 5 }}>
        <button
          onClick={async () => {
            const response = await fetch(`/api/token-profiles/${user.id}`, {
              headers: { Authorization: `Bearer ${user.token}` },
            });
            if (!response.ok) return;
            const profile = await response.json();
            const name = window.prompt(
              "Companion or summon name?",
              "Ranger Companion",
            );
            if (!name) return;
            const category =
              window.prompt(
                "Category (Beast, Fey, Elemental, Construct, Undead...)?",
                "Beast",
              ) || "Beast";
            const companion = {
              id: `companion-${Date.now()}`,
              name,
              category,
              vision_range: 30,
            };
            const saved = await fetch(`/api/token-profiles/${user.id}`, {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${user.token}`,
              },
              body: JSON.stringify({
                ...profile,
                companions: [...(profile.companions || []), companion],
              }),
            });
            setStatus(
              saved.ok
                ? `${name} added as your second movable token`
                : "Companion could not be added",
            );
          }}
        >
          Add Companion / Summon Token
        </button>
      </div>
      <div style={{ marginTop: 5, display: "flex", gap: 5, flexWrap: "wrap" }}>
        <button
          onClick={async () => {
            setStatus("Exporting PDF...");
            const response = await fetch(
              `/api/characters/${user.id}/export-pdf`,
              { headers: { Authorization: `Bearer ${user.token}` } },
            );
            if (!response.ok) {
              setStatus("PDF export failed");
              return;
            }
            const blob = await response.blob(),
              link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download =
              (character.name || "character").replace(/[^a-z0-9_-]/gi, "_") +
              ".pdf";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            setStatus("PDF exported with current level-up data");
          }}
        >
          Export Current PDF
        </button>
        <button
          className="wipe-character-button"
          onClick={async () => {
            if (
              !confirm(
                "WARNING: This permanently deletes your character sheet, every level-up, class choice, learned spell and character token. Export your current PDF first. Continue?",
              )
            )
              return;
            const confirmation = prompt(
              "Type delete to permanently delete this character.",
            );
            if (
              String(confirmation || "")
                .trim()
                .toLowerCase() !== "delete"
            )
              return;
            const response = await fetch(`/api/characters/${user.id}/wipe`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${user.token}`,
              },
              body: JSON.stringify({ confirmation }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
              setStatus(result.message || "Character wipe failed");
              return;
            }
            alert(result.message);
            location.reload();
          }}
        >
          Wipe My Character
        </button>
      </div>
      <small
        style={{
          color:
            status === "Save failed" || status.includes("failed")
              ? "#ef9a9a"
              : "#9ccc65",
        }}
      >
        {status}
      </small>
      <FeatChoices
        character={character}
        user={user}
        onChange={acceptCharacter}
      />
      <div
        style={{ display: "flex", gap: 5, margin: "7px 0", flexWrap: "wrap" }}
      >
        <button onClick={() => setPage(1)} disabled={page === 1}>
          Page 1: Stats
        </button>
        <button onClick={() => setPage(2)} disabled={page === 2}>
          Page 2: Inventory
        </button>
        <button onClick={() => setPage(3)} disabled={page === 3}>
          Page 3: Spells
        </button>
        <button onClick={() => setPage(4)} disabled={page === 4}>
          Page 4: Traits &amp; Features
        </button>
      </div>
      {page === 1 ? (
        <>
          <label>
            Name
            <input
              style={inputStyle}
              value={character.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <div className="class-level-row">
            <label>
              Class
              <div className="character-class-display">
                {classEntries.length ? (
                  classEntries.map(([name, level]) => (
                    <span key={name}>
                      <strong>
                        {name} {level}
                      </strong>
                      {character.subclasses?.[name] && (
                        <small>{character.subclasses[name]}</small>
                      )}
                    </span>
                  ))
                ) : (
                  <span>
                    <strong>
                      {character.character_class || "Class not imported"}{" "}
                      {character.level || ""}
                    </strong>
                    {character.subclass && <small>{character.subclass}</small>}
                  </span>
                )}
              </div>
            </label>
            <label>
              Character Level
              <input
                type="number"
                style={inputStyle}
                value={character.level || 0}
                readOnly
                title="Your DM grants level-ups"
              />
            </label>
          </div>
          {character.level_grants > 0 ? (
            <button
              className="level-up-ready"
              onClick={() => setLevelUpOpen(true)}
            >
              Open Level-Up · Level {Math.min(20, (character.level || 0) + 1)} (
              {character.level_grants} available)
            </button>
          ) : (
            <small className="level-up-locked">
              Level-ups are granted by your DM.
            </small>
          )}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, 1fr)",
              gap: 6,
              marginTop: 8,
            }}
          >
            {(
              [
                ["HP", "hp_current"],
                ["Max", "hp_max"],
                ["AC", "ac"],
                ["Speed", "speed"],
              ] as const
            ).map(([label, key]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  style={inputStyle}
                  value={character[key]}
                  onChange={(e) => update({ [key]: Number(e.target.value) })}
                />
              </label>
            ))}
            <label>
              Initiative
              <button
                style={{ width: "100%", height: 32 }}
                onClick={() =>
                  onInitiative?.(
                    Math.floor(((character.abilities.dex || 10) - 10) / 2) +
                      (character.initiative_bonus || 0),
                  )
                }
              >
                Roll{" "}
                {Math.floor(((character.abilities.dex || 10) - 10) / 2) +
                  (character.initiative_bonus || 0) >=
                0
                  ? "+"
                  : ""}
                {Math.floor(((character.abilities.dex || 10) - 10) / 2) +
                  (character.initiative_bonus || 0)}
              </button>
            </label>
          </div>
          {specialResources.length > 0 && (
            <>
              <h4 style={{ marginBottom: 5 }}>Class Resources</h4>
              <div className="class-resource-grid">
                {specialResources.map(([key, resource]) => (
                  <article key={key}>
                    <span>
                      <strong>{resource.label}</strong>
                      {resource.die && <b>{resource.die}</b>}
                      <small>{resource.recovery}</small>
                    </span>
                    {resource.die && resource.max === 1 ? (
                      <button
                        onClick={() =>
                          onRoll(
                            resource.label,
                            Number(resource.die?.slice(1)),
                            0,
                          )
                        }
                      >
                        Roll {resource.die}
                      </button>
                    ) : (
                      <div>
                        <button
                          disabled={resource.current >= resource.max}
                          onClick={() =>
                            update(
                              {
                                resources: {
                                  ...(character.resources || {}),
                                  [key]: {
                                    ...resource,
                                    current: Math.min(
                                      resource.max,
                                      resource.current + 1,
                                    ),
                                  },
                                },
                              },
                              true,
                            )
                          }
                        >
                          +
                        </button>
                        <strong>
                          {resource.current}/{resource.max}
                        </strong>
                        <button
                          disabled={resource.current <= 0}
                          onClick={() =>
                            update(
                              {
                                resources: {
                                  ...(character.resources || {}),
                                  [key]: {
                                    ...resource,
                                    current: Math.max(0, resource.current - 1),
                                  },
                                },
                              },
                              true,
                            )
                          }
                        >
                          −
                        </button>
                        <button
                          onClick={() =>
                            update(
                              {
                                resources: {
                                  ...(character.resources || {}),
                                  [key]: { ...resource, current: resource.max },
                                },
                              },
                              true,
                            )
                          }
                        >
                          Restore
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}
          <h4 style={{ marginBottom: 5 }}>Abilities - click to roll</h4>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 6,
            }}
          >
            {["str", "dex", "con", "int", "wis", "cha"].map((ability) => (
              <div key={ability}>
                <button
                  onClick={() =>
                    onRoll(
                      ability.toUpperCase(),
                      20,
                      Math.floor(
                        ((character.abilities[ability] ?? 10) - 10) / 2,
                      ),
                    )
                  }
                  style={{ width: "100%", fontWeight: 700 }}
                >
                  {ability.toUpperCase()} {character.abilities[ability] ?? 10}
                </button>
              </div>
            ))}
          </div>
          <h4 style={{ marginBottom: 5 }}>Skills - click to roll</h4>
          <div className="character-skill-grid">
            {Object.entries(SKILL_LABELS).map(([key, label]) => {
              const rank = Math.max(Number(character.skill_proficiencies?.[key] || 0),subclassSkillRank(character,key)),
                ability = SKILL_ABILITIES[key],
                abilityModifier = Math.floor(
                  ((character.abilities[ability] ?? 10) - 10) / 2,
                ),
                modifier =
                  abilityModifier + (character.proficiency_bonus || 2) * rank + subclassCheckBonus(character,ability);
              const setRank = (next: number) =>
                update(
                  {
                    skill_proficiencies: {
                      ...(character.skill_proficiencies || {}),
                      [key]: next,
                    },
                    skills: {
                      ...character.skills,
                      [key]:
                        abilityModifier +
                        (character.proficiency_bonus || 2) * next,
                    },
                  },
                  true,
                );
              return (
                <div className="character-skill-row" key={key}>
                  <button onClick={() => onRoll(label, 20, modifier)}>
                    <span>{label}</span>
                    <strong>
                      {modifier >= 0 ? "+" : ""}
                      {modifier}
                    </strong>
                  </button>
                  <label title="Add your proficiency bonus">
                    <input
                      type="checkbox"
                      checked={rank >= 1}
                      disabled={subclassSkillRank(character,key)>0}
                      onChange={(e) => setRank(e.target.checked ? 1 : 0)}
                    />
                    P
                  </label>
                  <label title="Add twice your proficiency bonus">
                    <input
                      type="checkbox"
                      checked={rank === 2}
                      onChange={(e) =>
                        setRank(e.target.checked ? 2 : Math.min(rank, 1))
                      }
                    />
                    E
                  </label>
                </div>
              );
            })}
          </div>
        </>
      ) : page === 2 ? (
        <>
          <h4 style={{ marginBottom: 5 }}>Inventory</h4>
          <textarea
            style={{ ...inputStyle, minHeight: 130, resize: "vertical" }}
            value={character.inventory.join("\n")}
            onChange={(e) => update({ inventory: e.target.value.split("\n") })}
            placeholder="One item per line"
          />
          <h4 style={{ marginBottom: 5 }}>Money</h4>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, 1fr)",
              gap: 4,
            }}
          >
            {["cp", "sp", "ep", "gp", "pp"].map((coin) => (
              <label key={coin}>
                {coin.toUpperCase()}
                <input
                  type="number"
                  style={inputStyle}
                  value={character.coins[coin] || 0}
                  onChange={(e) =>
                    update({
                      coins: {
                        ...character.coins,
                        [coin]: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
          <h4 style={{ marginBottom: 5 }}>Weapons</h4>
          {character.weapons.map((weapon, index) => (
            <div
              key={index}
              style={{
                display: "grid",
                gridTemplateColumns: "1.5fr 0.7fr 1fr auto",
                gap: 4,
                marginBottom: 4,
              }}
            >
              {(["name", "attack", "damage"] as const).map((field) => (
                <input
                  key={field}
                  aria-label={field}
                  placeholder={field}
                  style={inputStyle}
                  value={weapon[field]}
                  onChange={(e) =>
                    update({
                      weapons: character.weapons.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, [field]: e.target.value }
                          : item,
                      ),
                    })
                  }
                />
              ))}
              <button
                onClick={() =>
                  update({
                    weapons: character.weapons.filter(
                      (_, itemIndex) => itemIndex !== index,
                    ),
                  })
                }
              >
                x
              </button>
            </div>
          ))}
          <button
            onClick={() =>
              update({
                weapons: [
                  ...character.weapons,
                  { name: "", attack: "", damage: "" },
                ],
              })
            }
          >
            Add weapon
          </button>
        </>
      ) : page === 3 ? (
        <>
          <div
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}
          >
            <label>
              Spell Attack
              <input
                type="number"
                style={inputStyle}
                value={character.spell_attack_bonus}
                onChange={(e) =>
                  update({ spell_attack_bonus: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Spell Save DC
              <input
                type="number"
                style={inputStyle}
                value={character.spell_save_dc}
                onChange={(e) =>
                  update({ spell_save_dc: Number(e.target.value) })
                }
              />
            </label>
          </div>
          <h4 style={{ marginBottom: 5 }}>Spell Slots</h4>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 5,
            }}
          >
            {Array.from({ length: 9 }, (_, index) => {
              const level = String(index + 1);
              const slot = character.spell_slots[level] || {
                max: 0,
                remaining: 0,
              };
              return (
                <div
                  key={level}
                  style={{ background: "#292e39", padding: 5, borderRadius: 5 }}
                >
                  <strong>Level {level}</strong>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 3 }}
                  >
                    <button
                      title="Restore one slot"
                      onClick={() =>
                        update(
                          {
                            spell_slots: {
                              ...character.spell_slots,
                              [level]: {
                                ...slot,
                                remaining: Math.min(
                                  slot.max,
                                  slot.remaining + 1,
                                ),
                              },
                            },
                          },
                          true,
                        )
                      }
                    >
                      +
                    </button>
                    <span>
                      {slot.remaining}/{slot.max}
                    </span>
                    <button
                      title="Remove one slot"
                      onClick={() =>
                        update(
                          {
                            spell_slots: {
                              ...character.spell_slots,
                              [level]: {
                                ...slot,
                                remaining: Math.max(0, slot.remaining - 1),
                              },
                            },
                          },
                          true,
                        )
                      }
                    >
                      −
                    </button>
                  </div>
                  <label>
                    <small>Maximum</small>
                    <input
                      type="number"
                      min="0"
                      style={{ ...inputStyle, padding: 2 }}
                      value={slot.max}
                      onChange={(e) => {
                        const max = Math.max(0, Number(e.target.value));
                        update(
                          {
                            spell_slots: {
                              ...character.spell_slots,
                              [level]: {
                                max,
                                remaining: Math.min(max, slot.remaining),
                              },
                            },
                          },
                          true,
                        );
                      }}
                    />
                  </label>
                </div>
              );
            })}
          </div>
          <button
            style={{ marginTop: 6 }}
            onClick={async () => {
              try {
                const response = await fetch(
                  `/api/characters/${user.id}/long-rest`,
                  {
                    method: "POST",
                    headers: {
                      Authorization: `Bearer ${user.token}`,
                      "Content-Type": "application/json",
                    },
                    body: "{}",
                  },
                );
                const body = await response.json();
                if (!response.ok) throw Error(body.message);
                acceptCharacter(body.character);
                setStatus("Spell slots and Long Rest resources restored");
              } catch (error) {
                setStatus(
                  error instanceof Error ? error.message : "Rest failed",
                );
              }
            }}
          >
            Long Rest: Restore Slots & Resources
          </button>
          <h4>Learned Spells</h4>
          {character.known_spells.length ? (
            character.known_spells.map((name) => {
              const spell = SPELLS.find((item) => item.name === name);
              const damage = spell?.damageDice?.[0]
                ? parseDice(spell.damageDice[0])
                : null;
              const subclassSources=subclassSpellSources(character,name),subclassGrant=subclassSources[0];
              const featGrant = character.feat_spells?.[name];
              const featChoice =
                featGrant && character.feat_choices?.[featGrant.feat];
              const featResource =
                featChoice &&
                character.resources?.[
                  `magic_initiate_${featChoice.list.toLowerCase()}`
                ];
              const featBonus = featGrant
                ? Number(character.proficiency_bonus || 2) +
                  Math.floor(
                    (Number(character.abilities[featGrant.ability] || 10) -
                      10) /
                      2,
                  )
                : subclassGrant ? subclassSpellBonus(character,subclassGrant.ability) : character.spell_attack_bonus;
              const available =
                !spell ||
                spell.level === 0 ||
                (featResource?.current || 0) > 0 ||
                (subclassGrant?.free_resource && (character.resources?.[subclassGrant.free_resource]?.current||0)>0) || subclassGrant?.mode==='ritual-only' || (subclassGrant?.cost && (character.resources?.[subclassGrant.cost.resource]?.current||0)>=subclassGrant.cost.amount) ||
                (character.spell_slots[String(spell.level)]?.remaining || 0) >
                  0;
              return (
                <div
                  key={name}
                  style={{
                    background: "#292e39",
                    padding: 6,
                    borderRadius: 5,
                    marginBottom: 5,
                  }}
                >
                  <strong>{name}</strong>
                  {subclassGrant&&<small> · {subclassGrant.subclass} · {subclassGrant.ability.toUpperCase()} · Attack +{subclassSpellBonus(character,subclassGrant.ability)} · DC {8+subclassSpellBonus(character,subclassGrant.ability)} · {subclassGrant.mode}{subclassGrant.free_resource?' · Free casts: '+(character.resources?.[subclassGrant.free_resource]?.current||0):''}</small>}
                  {featGrant && (
                    <small>
                      {" "}
                      · {featGrant.feat} · {featGrant.ability.toUpperCase()} ·
                      Attack +{featBonus} · DC {8 + featBonus}
                      {featGrant.level > 0
                        ? ` · ${featResource?.current || 0}/1 free cast`
                        : ""}
                    </small>
                  )}
                  <br />
                  <small>
                    {spell
                      ? `${spell.level === 0 ? "Cantrip · unlimited" : `Level ${spell.level} · ${character.spell_slots[String(spell.level)]?.remaining || 0} slots left`} · ${spell.school}`
                      : "Spell"}
                  </small>
                  <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                    {spell && (
                      <button
                        disabled={!available}
                        onClick={() =>
                          onCast(spell, spell.attackType === "spell attack",featGrant?undefined:subclassGrant?.className)
                        }
                      >
                        {spell.attackType === "spell attack"
                          ? `Cast / Hit d20 ${featBonus >= 0 ? "+" : ""}${featBonus}`
                          : "Cast"}
                      </button>
                    )}
                    {damage && (
                      <button
                        onClick={() =>
                          onRoll(
                            `${name} damage`,
                            damage.sides,
                            damage.modifier,
                            damage.count,
                          )
                        }
                      >
                        Damage {spell?.damageDice[0]}
                      </button>
                    )}
                    {!featGrant && !subclassGrant && (
                      <button
                        onClick={() =>
                          update({
                            known_spells: character.known_spells.filter(
                              (item) => item !== name,
                            ),
                          })
                        }
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <small style={{ color: "#999" }}>
              Search for a spell and add it to this character.
            </small>
          )}
        </>
      ) : (
        <div className="character-features-page">
          <div className="features-page-title">
            <h3>Traits &amp; Features</h3>
            <small>Click any feature to expand its full description.</small>
          </div>
          {featureGroups.map((group) => (
            <section
              className="feature-level-group"
              key={group.className + "-" + group.level}
            >
              <h4>
                {group.className} · Level {group.level}
              </h4>
              {[...group.features, ...group.subclassFeatures].map((feature) => (
                <details className="character-feature" key={feature.name}>
                  <summary>
                    <strong>{feature.name}</strong>
                    <span>View details</span>
                  </summary>
                  <p>{feature.description}</p>
                </details>
              ))}
            </section>
          ))}
          {Object.entries(character.subclass_effects||{}).map(([name,effect])=><section className="feature-level-group" key={'subclass-details-'+name}><h4>{name} · Subclass benefits and choices</h4>{effect.proficiencies?.length>0&&<p>Proficiencies: {effect.proficiencies.map((p:any)=>p.name).join(', ')}</p>}{effect.bonuses?.map((b:any,i:number)=><p key={i}>{b.kind.replaceAll('_',' ')}: {String(b.value)}{b.condition?' · '+b.condition:''}</p>)}{Object.entries(effect.choices||{}).map(([key,values])=><p key={key}>{key.replaceAll('_',' ')}: {(values as string[]).join(', ')||'Pending choice'}</p>)}</section>)}
          {character.feats?.length ? (
            <section className="feature-level-group">
              <h4>Feats</h4>
              {character.feats.map((name) => (
                <details className="character-feature" key={name}>
                  <summary>
                    <strong>{name}</strong>
                    <span>View details</span>
                  </summary>
                  <p>
                    {character.feat_choices?.[name]
                      ? `Spells granted: ${[...character.feat_choices[name].cantrips, character.feat_choices[name].spell].join(", ")}. Cast them on the Spells page.`
                      : name === "Tough"
                        ? "Maximum HP increases by 2 per character level. Applied automatically."
                        : name === "Alert"
                          ? "Your proficiency bonus is added to initiative. Applied automatically. Initiative swapping is handled with the DM."
                          : name === "Lucky"
                            ? "Luck points are tracked under Resources and restored on a Long Rest. Spend a point when applying advantage or disadvantage with your DM."
                            : name === "Mobile"
                              ? "Speed increases by 10 feet automatically. Resolve its other movement benefits with your DM."
                              : "Resolve this feat’s other benefits with your DM; automatic effects are not implemented for this feat."}
                  </p>
                </details>
              ))}
            </section>
          ) : null}
          {!featureGroups.length && (
            <p>
              No class features are available yet. Choose a class or import a
              completed character sheet.
            </p>
          )}
        </div>
      )}
      {notesOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(0,0,0,0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              width: "min(700px, 85vw)",
              background: "#252a35",
              border: "1px solid #697386",
              borderRadius: 8,
              padding: 16,
            }}
          >
            <h3>Session Notes</h3>
            <textarea
              autoFocus
              style={{ ...inputStyle, minHeight: "45vh" }}
              value={character.notes}
              onChange={(e) => update({ notes: e.target.value })}
            />
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 6,
                marginTop: 8,
              }}
            >
              <button onClick={() => setNotesOpen(false)}>Close</button>
              <button
                onClick={async () => {
                  if (await save()) setNotesOpen(false);
                }}
              >
                Save Notes
              </button>
            </div>
          </div>
        </div>
      )}
      {tokenOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 110,
            background: "rgba(0,0,0,.75)",
            display: "grid",
            placeItems: "center",
          }}
        >
          <div
            style={{
              width: 360,
              background: "#252a35",
              padding: 16,
              borderRadius: 8,
            }}
          >
            <h3>Persistent Player Token</h3>
            <label>
              Token name
              <input
                style={inputStyle}
                value={tokenProfile.name}
                onChange={(e) =>
                  setTokenProfile({ ...tokenProfile, name: e.target.value })
                }
              />
            </label>
            <label>
              Vision range (feet)
              <input
                type="number"
                min="0"
                step="5"
                style={inputStyle}
                value={tokenProfile.vision_range}
                onChange={(e) =>
                  setTokenProfile({
                    ...tokenProfile,
                    vision_range: Number(e.target.value),
                  })
                }
              />
            </label>
            <label>
              Token image
              <input
                type="file"
                accept="image/*"
                style={inputStyle}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () =>
                    setTokenProfile((current) => ({
                      ...current,
                      imageData: String(reader.result),
                    }));
                  reader.readAsDataURL(file);
                }}
              />
            </label>
            <p>
              <small>
                This token follows your account onto every encounter map. Only
                you and the DM can move it.
              </small>
            </p>
            <div
              style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}
            >
              <button onClick={() => setTokenOpen(false)}>Cancel</button>
              <button
                onClick={async () => {
                  await fetch(`/api/token-profiles/${user.id}`, {
                    method: "PUT",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${user.token}`,
                    },
                    body: JSON.stringify(tokenProfile),
                  });
                  setTokenOpen(false);
                }}
              >
                Save Token
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
export default CharacterPanel;
