import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllProjects,
  deleteCustomPreset,
  deleteProject,
  duplicateProject,
  getProject,
  listCustomPresets,
  listProjects,
  saveCustomPreset,
  saveProject,
} from '../storage/projectStore';
import {
  createDefaultAdjustments,
  createDefaultCollageSettings,
  createDefaultPhotoEditState,
  createDefaultPortraitEffects,
  type CollageProject,
  type PhotoProject,
} from '../types/studio';

describe('Local project & preset persistence', () => {
  beforeEach(async () => {
    localStorage.clear();
    await clearAllProjects();
  });

  it('saves, lists, reopens, duplicates, and deletes photo and collage projects across simulated reload', async () => {
    const photoProject: PhotoProject = {
      id: 'photo_1',
      kind: 'photo',
      name: 'Clara Studio',
      createdAt: 1000,
      updatedAt: 1000,
      thumbnailDataUrl: 'data:image/png;base64,thumb1',
      sourceImageDataUrl: 'data:image/png;base64,src1',
      editState: {
        ...createDefaultPhotoEditState(),
        filterId: 'peach-bloom',
        filterIntensity: 75,
      },
    };

    const collageProject: CollageProject = {
      id: 'collage_1',
      kind: 'collage',
      name: 'Weekend Trio',
      createdAt: 2000,
      updatedAt: 2000,
      thumbnailDataUrl: 'data:image/png;base64,thumb2',
      ...createDefaultCollageSettings(),
      templateId: '3-hero-top',
    };

    await saveProject(photoProject);
    await saveProject(collageProject);

    // Simulate reload by inspecting persisted localStorage fallback directly + re-reading via store
    const rawStored = localStorage.getItem('lfs_projects_v1');
    expect(rawStored).toBeTruthy();

    const list = await listProjects();
    expect(list).toHaveLength(2);
    expect(list.map((p) => p.id)).toContain('photo_1');
    expect(list.map((p) => p.id)).toContain('collage_1');

    const reopened = await getProject('photo_1');
    expect(reopened?.kind).toBe('photo');
    if (reopened?.kind === 'photo') {
      expect(reopened.editState.filterId).toBe('peach-bloom');
      expect(reopened.editState.filterIntensity).toBe(75);
    }

    const duplicated = await duplicateProject('photo_1');
    expect(duplicated).not.toBeNull();
    expect(duplicated!.id).not.toBe('photo_1');
    expect(duplicated!.name).toBe('Clara Studio (Copy)');

    const afterDuplicate = await listProjects();
    expect(afterDuplicate).toHaveLength(3);

    const deleted = await deleteProject('collage_1');
    expect(deleted).toBe(true);
    expect(await getProject('collage_1')).toBeNull();
    expect(await listProjects()).toHaveLength(2);
  });

  it('saves, lists, and deletes custom user presets', async () => {
    const saved = await saveCustomPreset({
      id: 'preset_1',
      name: 'My Soft Glam',
      category: 'custom',
      createdAt: 5000,
      filterId: 'warm-glow',
      filterIntensity: 65,
      adjustments: { ...createDefaultAdjustments(), exposure: 12 },
      portrait: { ...createDefaultPortraitEffects(), skinSmooth: 40 },
    });

    expect(saved.id).toBe('preset_1');
    const presets = await listCustomPresets();
    expect(presets).toHaveLength(1);
    expect(presets[0].name).toBe('My Soft Glam');

    const removed = await deleteCustomPreset('preset_1');
    expect(removed).toBe(true);
    expect(await listCustomPresets()).toHaveLength(0);
  });
});
