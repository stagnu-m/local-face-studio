import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { clearAllProjects } from '../storage/projectStore';

describe('Local Face Studio UI flows', () => {
  beforeEach(async () => {
    localStorage.clear();
    await clearAllProjects();
  });

  it('imports a sample portrait, applies filter + intensity, previews Before/After, supports Undo/Redo, and saves/reopens project', async () => {
    render(<App />);

    // Home screen loads with empty projects & bundled sample portraits
    expect(await screen.findByTestId('home-screen')).toBeInTheDocument();
    expect(await screen.findByTestId('saved-projects-empty')).toBeInTheDocument();

    // Tap bundled Sample Portrait (Clara)
    fireEvent.click(screen.getByTestId('sample-portrait-sample-clara'));
    expect(await screen.findByTestId('photo-editor-screen')).toBeInTheDocument();
    expect(screen.getByTestId('editor-canvas')).toBeInTheDocument();

    // Select a filter preset and adjust intensity slider
    fireEvent.click(screen.getByTestId('filter-preset-kodak-warm'));
    expect(screen.getByTestId('filter-intensity-value')).toHaveTextContent('80%');

    const slider = screen.getByTestId('filter-intensity-slider');
    fireEvent.change(slider, { target: { value: '65' } });
    expect(screen.getByTestId('filter-intensity-value')).toHaveTextContent('65%');

    // Press-and-hold Before/After preview shows Original indicator, releasing restores edited state
    const holdBtn = screen.getByTestId('before-after-hold');
    fireEvent.pointerDown(holdBtn);
    expect(screen.getByTestId('editor-viewport')).toHaveAttribute('data-showing-original', 'true');
    expect(screen.getByTestId('original-indicator')).toHaveTextContent('Original');

    fireEvent.pointerUp(holdBtn);
    expect(screen.getByTestId('editor-viewport')).toHaveAttribute('data-showing-original', 'false');
    expect(screen.queryByTestId('original-indicator')).not.toBeInTheDocument();

    // Accessible lock toggle also works
    const toggleBtn = screen.getByTestId('before-after-toggle');
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('original-indicator')).toBeInTheDocument();
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

    // Undo and Redo restore intensity step
    fireEvent.click(screen.getByTestId('editor-undo-btn'));
    expect(screen.getByTestId('filter-intensity-value')).toHaveTextContent('80%');

    fireEvent.click(screen.getByTestId('editor-redo-btn'));
    expect(screen.getByTestId('filter-intensity-value')).toHaveTextContent('65%');

    // Save project and return to Home
    fireEvent.click(screen.getByTestId('editor-save-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('editor-status-banner')).toHaveTextContent('Project saved locally');
    });

    fireEvent.click(screen.getByTestId('editor-back-btn'));
    expect(await screen.findByTestId('home-screen')).toBeInTheDocument();

    const grid = await screen.findByTestId('saved-projects-grid');
    expect(grid).toHaveTextContent('Clara Portrait');

    // Reopen saved project and verify filter intensity persisted
    const openBtn = screen.getByRole('button', { name: 'Open Clara Portrait' });
    fireEvent.click(openBtn);
    expect(await screen.findByTestId('photo-editor-screen')).toBeInTheDocument();
    expect(screen.getByTestId('filter-intensity-value')).toHaveTextContent('65%');
  });

  it('switches to Collage Maker, selects 3-photo layout and aspect ratio, populates cell, and saves collage project', async () => {
    render(<App />);
    expect(await screen.findByTestId('home-screen')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('home-new-collage-top'));
    expect(await screen.findByTestId('collage-editor-screen')).toBeInTheDocument();

    // Pick 3-photo layout
    fireEvent.click(screen.getByTestId('collage-count-3'));
    fireEvent.click(screen.getByTestId('collage-template-3-hero-top'));
    expect(screen.getByTestId('collage-cell-cell-3')).toBeInTheDocument();

    // Switch to Style tab and select 4:5 aspect ratio
    fireEvent.click(screen.getByTestId('collage-tab-style'));
    fireEvent.click(screen.getByTestId('collage-aspect-4:5'));

    // Select Cell 1 and assign bundled sample portrait
    fireEvent.click(screen.getByTestId('collage-cell-cell-1'));
    expect(screen.getByTestId('collage-panel-cell')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('collage-cell-sample-sample-hana'));

    // Save collage and verify it appears in Home Saved Projects
    fireEvent.click(screen.getByTestId('collage-save-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('collage-status-banner')).toHaveTextContent('Collage saved locally');
    });

    fireEvent.click(screen.getByTestId('collage-back-btn'));
    const grid = await screen.findByTestId('saved-projects-grid');
    expect(grid).toHaveTextContent('Studio Collage');
  });
});
