import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { SamplePortrait } from './assets/samples';
import { captureFromCamera, pickFromLibrary } from './bridge/nativeBridge';
import { CollageEditor } from './components/CollageEditor';
import { HomeScreen } from './components/HomeScreen';
import { PhotoEditor } from './components/PhotoEditor';
import {
  deleteProject,
  duplicateProject,
  listProjects,
} from './storage/projectStore';
import type {
  CollageProject,
  PhotoProject,
  SavedProject,
  StudioScreen,
} from './types/studio';

export function App(): ReactElement {
  const [screen, setScreen] = useState<StudioScreen>('home');
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);
  const [homeStatus, setHomeStatus] = useState<string | null>(null);

  const [activePhotoSource, setActivePhotoSource] = useState<string | null>(null);
  const [activePhotoName, setActivePhotoName] = useState<string>('Portrait Edit');
  const [activePhotoProject, setActivePhotoProject] = useState<PhotoProject | null>(null);
  const [activeCollageProject, setActiveCollageProject] =
    useState<CollageProject | null>(null);

  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const loaded = await listProjects();
      setProjects(loaded);
    } catch {
      setProjects([]);
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  useEffect(() => {
    if (!homeStatus) return;
    const timer = setTimeout(() => setHomeStatus(null), 2600);
    return () => clearTimeout(timer);
  }, [homeStatus]);

  const handleImportLibrary = async () => {
    try {
      const picked = await pickFromLibrary();
      if (!picked?.dataUrl) return;
      setActivePhotoProject(null);
      setActivePhotoSource(picked.dataUrl);
      setActivePhotoName(picked.name?.replace(/\.[^.]+$/, '') || 'Imported Photo');
      setScreen('photo-editor');
    } catch {
      setHomeStatus('Unable to import photo');
    }
  };

  const handleCaptureCamera = async () => {
    try {
      const captured = await captureFromCamera();
      if (!captured?.dataUrl) return;
      setActivePhotoProject(null);
      setActivePhotoSource(captured.dataUrl);
      setActivePhotoName('Camera Portrait');
      setScreen('photo-editor');
    } catch {
      setHomeStatus('Camera capture unavailable');
    }
  };

  const handleOpenSample = (sample: SamplePortrait) => {
    setActivePhotoProject(null);
    setActivePhotoSource(sample.src);
    setActivePhotoName(`${sample.name} Portrait`);
    setScreen('photo-editor');
  };

  const handleNewCollage = () => {
    setActiveCollageProject(null);
    setScreen('collage-editor');
  };

  const handleOpenProject = (project: SavedProject) => {
    if (project.kind === 'photo') {
      setActivePhotoProject(project);
      setActivePhotoSource(project.sourceImageDataUrl);
      setActivePhotoName(project.name);
      setScreen('photo-editor');
      return;
    }
    setActiveCollageProject(project);
    setScreen('collage-editor');
  };

  const handleDuplicateProject = async (projectId: string) => {
    const duplicated = await duplicateProject(projectId);
    if (duplicated) {
      await refreshProjects();
      setHomeStatus(`Duplicated "${duplicated.name}"`);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    const removed = await deleteProject(projectId);
    if (removed) {
      await refreshProjects();
      setHomeStatus('Project deleted');
    }
  };

  const handleBackToHome = () => {
    setScreen('home');
    void refreshProjects();
  };

  const handleProjectSaved = (saved: SavedProject) => {
    setProjects((prev) => {
      const filtered = prev.filter((p) => p.id !== saved.id);
      return [saved, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  };

  if (screen === 'photo-editor' && activePhotoSource) {
    return (
      <PhotoEditor
        initialProject={activePhotoProject}
        sourceImageDataUrl={activePhotoSource}
        initialName={activePhotoName}
        onBack={handleBackToHome}
        onProjectSaved={handleProjectSaved}
      />
    );
  }

  if (screen === 'collage-editor') {
    return (
      <CollageEditor
        initialProject={activeCollageProject}
        onBack={handleBackToHome}
        onProjectSaved={handleProjectSaved}
      />
    );
  }

  return (
    <HomeScreen
      projects={projects}
      loadingProjects={loadingProjects}
      onImportLibrary={() => void handleImportLibrary()}
      onCaptureCamera={() => void handleCaptureCamera()}
      onOpenSample={handleOpenSample}
      onNewCollage={handleNewCollage}
      onOpenProject={handleOpenProject}
      onDuplicateProject={(id) => void handleDuplicateProject(id)}
      onDeleteProject={(id) => void handleDeleteProject(id)}
      statusMessage={homeStatus}
    />
  );
}

export default App;
