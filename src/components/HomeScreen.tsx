import type { ReactElement } from 'react';
import { SAMPLE_PORTRAITS, type SamplePortrait } from '../assets/samples';
import type { SavedProject } from '../types/studio';
import {
  IconCamera,
  IconCollage,
  IconDuplicate,
  IconLock,
  IconPhotoLibrary,
  IconSparkles,
  IconTrash,
} from './Icons';

export interface HomeScreenProps {
  projects: SavedProject[];
  loadingProjects: boolean;
  onImportLibrary: () => void;
  onCaptureCamera: () => void;
  onOpenSample: (sample: SamplePortrait) => void;
  onNewCollage: () => void;
  onOpenProject: (project: SavedProject) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  statusMessage?: string | null;
}

function formatUpdatedTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return 'Saved';
  }
}

export function HomeScreen({
  projects,
  loadingProjects,
  onImportLibrary,
  onCaptureCamera,
  onOpenSample,
  onNewCollage,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  statusMessage,
}: HomeScreenProps): ReactElement {
  return (
    <div className="screen home-screen" data-testid="home-screen">
      <header className="home-header">
        <div className="home-brand">
          <div className="brand-badge">
            <IconSparkles size={18} />
          </div>
          <div>
            <h1 className="home-title">Local Face Studio</h1>
            <p className="home-subtitle">
              <IconLock size={12} />
              <span>100% On-Device Photo &amp; Collage Studio</span>
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn-pill btn-accent"
          onClick={onNewCollage}
          data-testid="home-new-collage-top"
        >
          <IconCollage size={16} />
          <span>Collage</span>
        </button>
      </header>

      {statusMessage ? (
        <div className="toast-banner" role="status" data-testid="home-status-banner">
          {statusMessage}
        </div>
      ) : null}

      <main className="home-content">
        <section className="home-section" aria-label="Import Photo">
          <div className="source-grid">
            <button
              type="button"
              className="source-card source-card-primary"
              onClick={onImportLibrary}
              data-testid="import-library-btn"
            >
              <span className="source-icon">
                <IconPhotoLibrary size={22} />
              </span>
              <span className="source-label">Photo Library</span>
              <span className="source-hint">Import local photo</span>
            </button>

            <button
              type="button"
              className="source-card"
              onClick={onCaptureCamera}
              data-testid="import-camera-btn"
            >
              <span className="source-icon">
                <IconCamera size={22} />
              </span>
              <span className="source-label">Camera</span>
              <span className="source-hint">Take a portrait</span>
            </button>

            <button
              type="button"
              className="source-card"
              onClick={onNewCollage}
              data-testid="import-collage-btn"
            >
              <span className="source-icon">
                <IconCollage size={22} />
              </span>
              <span className="source-label">New Collage</span>
              <span className="source-hint">2–6 photo grids</span>
            </button>
          </div>
        </section>

        <section className="home-section" aria-labelledby="samples-heading">
          <div className="section-header">
            <h2 id="samples-heading" className="section-title">
              Sample Portraits
            </h2>
            <span className="section-caption">Instant offline tryout</span>
          </div>
          <div className="samples-strip" data-testid="samples-strip">
            {SAMPLE_PORTRAITS.map((sample) => (
              <button
                key={sample.id}
                type="button"
                className="sample-card"
                onClick={() => onOpenSample(sample)}
                data-testid={`sample-portrait-${sample.id}`}
                aria-label={`Open sample ${sample.name}`}
              >
                <div className="sample-thumb-wrap">
                  <img
                    src={sample.src}
                    alt={sample.name}
                    className="sample-thumb"
                    loading="eager"
                  />
                </div>
                <span className="sample-name">{sample.name}</span>
                <span className="sample-subtitle">{sample.subtitle}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="home-section" aria-labelledby="saved-projects-heading">
          <div className="section-header">
            <h2 id="saved-projects-heading" className="section-title">
              Saved Projects
            </h2>
            <span className="section-caption">
              {projects.length} {projects.length === 1 ? 'project' : 'projects'}
            </span>
          </div>

          {loadingProjects ? (
            <div className="empty-projects" data-testid="saved-projects-loading">
              Loading saved projects...
            </div>
          ) : projects.length === 0 ? (
            <div className="empty-projects" data-testid="saved-projects-empty">
              <p className="empty-title">No saved projects yet</p>
              <p className="empty-subtitle">
                Tap any Sample Portrait above, import from Photos, or create a Collage to save edits locally.
              </p>
            </div>
          ) : (
            <div className="projects-grid" data-testid="saved-projects-grid">
              {projects.map((project) => (
                <article
                  key={project.id}
                  className="project-card"
                  data-testid={`project-card-${project.id}`}
                >
                  <button
                    type="button"
                    className="project-preview-btn"
                    onClick={() => onOpenProject(project)}
                    data-testid={`project-open-${project.id}`}
                    aria-label={`Open ${project.name}`}
                  >
                    {project.thumbnailDataUrl ? (
                      <img
                        src={project.thumbnailDataUrl}
                        alt={project.name}
                        className="project-thumb"
                      />
                    ) : (
                      <div className="project-thumb-placeholder">
                        {project.kind === 'collage' ? 'Collage' : 'Photo'}
                      </div>
                    )}
                    <span className="project-kind-badge">
                      {project.kind === 'collage' ? 'Collage' : 'Photo'}
                    </span>
                  </button>

                  <div className="project-meta">
                    <div className="project-info">
                      <span className="project-name">{project.name}</span>
                      <span className="project-time">
                        {formatUpdatedTime(project.updatedAt)}
                      </span>
                    </div>
                    <div className="project-actions">
                      <button
                        type="button"
                        className="icon-btn-sm"
                        onClick={() => onDuplicateProject(project.id)}
                        data-testid={`project-duplicate-${project.id}`}
                        aria-label={`Duplicate ${project.name}`}
                        title="Duplicate"
                      >
                        <IconDuplicate size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn-sm icon-btn-danger"
                        onClick={() => onDeleteProject(project.id)}
                        data-testid={`project-delete-${project.id}`}
                        aria-label={`Delete ${project.name}`}
                        title="Delete"
                      >
                        <IconTrash size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
