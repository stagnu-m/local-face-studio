import portraitClara from './portrait-clara.png';
import portraitMarcus from './portrait-marcus.png';
import portraitHana from './portrait-hana.png';
import portraitMateo from './portrait-mateo.png';

export interface SamplePortrait {
  id: string;
  name: string;
  subtitle: string;
  src: string;
  width: number;
  height: number;
}

export const SAMPLE_PORTRAITS: SamplePortrait[] = [
  {
    id: 'sample-clara',
    name: 'Clara',
    subtitle: 'Studio Soft Light',
    src: portraitClara,
    width: 480,
    height: 600,
  },
  {
    id: 'sample-marcus',
    name: 'Marcus',
    subtitle: 'Natural Outdoor',
    src: portraitMarcus,
    width: 480,
    height: 600,
  },
  {
    id: 'sample-hana',
    name: 'Hana',
    subtitle: 'Warm Editorial',
    src: portraitHana,
    width: 480,
    height: 600,
  },
  {
    id: 'sample-mateo',
    name: 'Mateo',
    subtitle: 'Golden Hour',
    src: portraitMateo,
    width: 480,
    height: 600,
  },
];
