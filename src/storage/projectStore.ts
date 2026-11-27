import {
  normalizePhotoEditState,
  type CustomPreset,
  type SavedProject,
} from '../types/studio';

const DB_NAME = 'local-face-studio-db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_PRESETS = 'presets';

const LS_PROJECTS_KEY = 'lfs_projects_v1';
const LS_PRESETS_KEY = 'lfs_presets_v1';

const memoryProjects = new Map<string, SavedProject>();
const memoryPresets = new Map<string, CustomPreset>();

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDB()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function readLocalStorageList<T>(key: string): T[] | null {
  if (!hasLocalStorage()) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return null;
  }
}

function writeLocalStorageList<T>(key: string, items: T[]): boolean {
  if (!hasLocalStorage()) return false;
  try {
    localStorage.setItem(key, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => {
      db.close();
      resolve((req.result as T[]) ?? []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error(`Failed reading ${storeName}`));
    };
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onsuccess = () => {
      db.close();
      resolve();
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error(`Failed writing ${storeName}`));
    };
  });
}

async function idbDelete(storeName: string, id: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    req.onsuccess = () => {
      db.close();
      resolve();
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error(`Failed deleting from ${storeName}`));
    };
  });
}

async function idbClear(storeName: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => {
      db.close();
      resolve();
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error(`Failed clearing ${storeName}`));
    };
  });
}

export function generateProjectId(prefix = 'proj'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeSavedProject(project: SavedProject): SavedProject {
  if (project.kind === 'photo') {
    return {
      ...project,
      editState: normalizePhotoEditState(project.editState),
    };
  }
  return project;
}

export async function listProjects(): Promise<SavedProject[]> {
  try {
    const items = await idbGetAll<SavedProject>(STORE_PROJECTS);
    return items.map(normalizeSavedProject).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    const lsItems = readLocalStorageList<SavedProject>(LS_PROJECTS_KEY);
    if (lsItems !== null) {
      return lsItems.map(normalizeSavedProject).sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return Array.from(memoryProjects.values())
      .map(normalizeSavedProject)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

export async function getProject(id: string): Promise<SavedProject | null> {
  const all = await listProjects();
  return all.find((item) => item.id === id) ?? null;
}

export async function saveProject(project: SavedProject): Promise<SavedProject> {
  const now = Date.now();
  const normalized = normalizeSavedProject(project);
  const record: SavedProject = {
    ...normalized,
    id: normalized.id || generateProjectId(normalized.kind),
    createdAt: normalized.createdAt || now,
    updatedAt: now,
  };

  try {
    await idbPut(STORE_PROJECTS, record);
    return record;
  } catch {
    const current = readLocalStorageList<SavedProject>(LS_PROJECTS_KEY);
    if (current !== null) {
      const idx = current.findIndex((p) => p.id === record.id);
      if (idx >= 0) {
        current[idx] = record;
      } else {
        current.unshift(record);
      }
      if (writeLocalStorageList(LS_PROJECTS_KEY, current)) {
        return record;
      }
    }
    memoryProjects.set(record.id, record);
    return record;
  }
}

export async function duplicateProject(id: string): Promise<SavedProject | null> {
  const original = await getProject(id);
  if (!original) return null;

  const now = Date.now();
  const cloned = JSON.parse(JSON.stringify(original)) as SavedProject;
  cloned.id = generateProjectId(original.kind);
  cloned.name = `${original.name} (Copy)`;
  cloned.createdAt = now;
  cloned.updatedAt = now;

  return saveProject(cloned);
}

export async function deleteProject(id: string): Promise<boolean> {
  const existing = await getProject(id);
  if (!existing) return false;

  try {
    await idbDelete(STORE_PROJECTS, id);
    return true;
  } catch {
    const current = readLocalStorageList<SavedProject>(LS_PROJECTS_KEY);
    if (current !== null) {
      writeLocalStorageList(
        LS_PROJECTS_KEY,
        current.filter((p) => p.id !== id)
      );
      return true;
    }
    memoryProjects.delete(id);
    return true;
  }
}

export async function clearAllProjects(): Promise<void> {
  memoryProjects.clear();
  try {
    await idbClear(STORE_PROJECTS);
  } catch {
    if (hasLocalStorage()) {
      localStorage.removeItem(LS_PROJECTS_KEY);
    }
  }
}

export async function listCustomPresets(): Promise<CustomPreset[]> {
  try {
    const items = await idbGetAll<CustomPreset>(STORE_PRESETS);
    return items.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    const lsItems = readLocalStorageList<CustomPreset>(LS_PRESETS_KEY);
    if (lsItems !== null) {
      return lsItems.sort((a, b) => b.createdAt - a.createdAt);
    }
    return Array.from(memoryPresets.values()).sort((a, b) => b.createdAt - a.createdAt);
  }
}

export async function saveCustomPreset(preset: CustomPreset): Promise<CustomPreset> {
  const record: CustomPreset = {
    ...preset,
    id: preset.id || generateProjectId('preset'),
    createdAt: preset.createdAt || Date.now(),
  };

  try {
    await idbPut(STORE_PRESETS, record);
    return record;
  } catch {
    const current = readLocalStorageList<CustomPreset>(LS_PRESETS_KEY);
    if (current !== null) {
      const idx = current.findIndex((p) => p.id === record.id);
      if (idx >= 0) {
        current[idx] = record;
      } else {
        current.unshift(record);
      }
      if (writeLocalStorageList(LS_PRESETS_KEY, current)) {
        return record;
      }
    }
    memoryPresets.set(record.id, record);
    return record;
  }
}

export async function deleteCustomPreset(id: string): Promise<boolean> {
  const all = await listCustomPresets();
  if (!all.some((p) => p.id === id)) return false;

  try {
    await idbDelete(STORE_PRESETS, id);
    return true;
  } catch {
    const current = readLocalStorageList<CustomPreset>(LS_PRESETS_KEY);
    if (current !== null) {
      writeLocalStorageList(
        LS_PRESETS_KEY,
        current.filter((p) => p.id !== id)
      );
      return true;
    }
    memoryPresets.delete(id);
    return true;
  }
}

export const projectStore = {
  generateProjectId,
  listProjects,
  getProject,
  saveProject,
  duplicateProject,
  deleteProject,
  clearAllProjects,
  listCustomPresets,
  saveCustomPreset,
  deleteCustomPreset,
};
