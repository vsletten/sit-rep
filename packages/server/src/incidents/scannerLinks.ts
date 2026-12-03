import type { ScannerLink } from '@sit-rep/shared';

interface RegionalScannerPreset {
  name: string;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  links: ScannerLink[];
}

const REGIONAL_SCANNERS: RegionalScannerPreset[] = [
  {
    name: 'King County / Seattle / Eastside WA',
    minLat: 47.15,
    maxLat: 47.82,
    minLon: -122.55,
    maxLon: -121.1,
    links: [
      {
        label: 'OpenMHz · King County PSERN',
        url: 'https://openmhz.com/system/psern',
        provider: 'openmhz',
      },
      {
        label: 'Broadcastify · King County Fire/EMS',
        url: 'https://www.broadcastify.com/listen/ctid/2974',
        provider: 'broadcastify',
      },
    ],
  },
  {
    name: 'San Francisco Bay Area CA',
    minLat: 37.55,
    maxLat: 37.9,
    minLon: -122.56,
    maxLon: -122.2,
    links: [
      {
        label: 'OpenMHz · San Francisco DEM',
        url: 'https://openmhz.com/system/sfdem',
        provider: 'openmhz',
      },
      {
        label: 'Broadcastify · San Francisco County',
        url: 'https://www.broadcastify.com/listen/ctid/220',
        provider: 'broadcastify',
      },
    ],
  },
  {
    name: 'Los Angeles County CA',
    minLat: 33.7,
    maxLat: 34.45,
    minLon: -118.7,
    maxLon: -117.65,
    links: [
      {
        label: 'OpenMHz · Browse LA Systems',
        url: 'https://openmhz.com/systems',
        provider: 'openmhz',
      },
      {
        label: 'Broadcastify · Los Angeles County',
        url: 'https://www.broadcastify.com/listen/ctid/201',
        provider: 'broadcastify',
      },
    ],
  },
  {
    name: 'New York City NY',
    minLat: 40.48,
    maxLat: 40.95,
    minLon: -74.26,
    maxLon: -73.68,
    links: [
      {
        label: 'OpenMHz · Browse NYC Systems',
        url: 'https://openmhz.com/systems',
        provider: 'openmhz',
      },
      {
        label: 'Broadcastify · New York City',
        url: 'https://www.broadcastify.com/listen/ctid/1855',
        provider: 'broadcastify',
      },
    ],
  },
];

export function scannerLinksForCoords(lat: number, lon: number): ScannerLink[] {
  for (const preset of REGIONAL_SCANNERS) {
    if (
      lat >= preset.minLat &&
      lat <= preset.maxLat &&
      lon >= preset.minLon &&
      lon <= preset.maxLon
    ) {
      return preset.links;
    }
  }
  return [
    {
      label: 'OpenMHz · Find Local Trunked Radio',
      url: 'https://openmhz.com/systems',
      provider: 'openmhz',
    },
    {
      label: 'Broadcastify · Live Audio Feeds',
      url: 'https://www.broadcastify.com/listen/',
      provider: 'broadcastify',
    },
  ];
}
