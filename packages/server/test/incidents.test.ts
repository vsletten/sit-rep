import { describe, expect, it } from 'vitest';
import {
  parseCaltransLcsJson,
  parseCustomGeoJson,
  parseNwsAlertsGeoJson,
  parseSeattleFire911Json,
  parseTomTomIncidentsJson,
  parseUsgsQuakesGeoJson,
  pickCaltransDistrict,
} from '../src/incidents/incidentsService.ts';

describe('IncidentsService Parsers', () => {
  it('parses Seattle Fire 911 CAD calls and filters out stale/invalid coordinates', () => {
    const now = Date.parse('2026-11-29T19:10:00Z');
    const items = parseSeattleFire911Json(
      [
        {
          incident_number: 'F260171497',
          type: 'Illegal Burn',
          address: '8th Ave S / S Jackson St',
          datetime: '2026-11-29T19:05:00.000Z',
          latitude: '47.599186',
          longitude: '-122.322445',
        },
        {
          incident_number: 'OLD-1',
          type: 'Aid Response',
          address: 'Old St',
          datetime: '2026-11-20T01:00:00.000Z',
          latitude: '47.61',
          longitude: '-122.33',
        },
      ],
      47.6062,
      -122.3321,
      now,
    );
    expect(items).toHaveLength(1);
    expect(items[0].category).toBe('fire_ems');
    expect(items[0].title).toBe('Illegal Burn');
    expect(items[0].address).toBe('8th Ave S / S Jackson St');
  });

  it('parses Caltrans LCS road/lane closures with start and end coordinates and selects California districts', () => {
    expect(pickCaltransDistrict(37.7749, -122.4194)).toBe(4); // Bay Area D04
    expect(pickCaltransDistrict(34.0522, -118.2437)).toBe(7); // Los Angeles D07
    expect(pickCaltransDistrict(47.6062, -122.3321)).toBeNull(); // Outside CA

    const closures = parseCaltransLcsJson(
      {
        data: [
          {
            lcs: {
              index: 'C1JB-0001',
              recordTimestamp: { recordEpoch: String(Math.floor(Date.now() / 1000)) },
              location: {
                travelFlowDirection: 'Northbound',
                begin: {
                  beginRoute: 'US-101',
                  beginLocationName: 'Cesar Chavez St',
                  beginNearbyPlace: 'San Francisco',
                  beginLatitude: '37.7480',
                  beginLongitude: '-122.4040',
                },
                end: {
                  endLatitude: '37.7550',
                  endLongitude: '-122.4035',
                },
              },
              closure: {
                typeOfClosure: 'Full Closure',
                typeOfWork: 'Emergency Bridge Repair',
                estimatedDelay: '20',
                lanesClosed: '3',
                totalExistingLanes: '3',
                code1097: { isCode1097: 'true' },
              },
            },
          },
        ],
      },
      37.7749,
      -122.4194,
    );

    expect(closures).toHaveLength(1);
    expect(closures[0].category).toBe('traffic');
    expect(closures[0].severity).toBe('severe');
    expect(closures[0].endLat).toBeCloseTo(37.755, 3);
    expect(closures[0].title).toContain('US-101');
  });

  it('parses NWS alerts with polygon geometry, USGS earthquakes, TomTom traffic, and custom GeoJSON', () => {
    const nws = parseNwsAlertsGeoJson(
      {
        features: [
          {
            id: 'urn:oid:nws-1',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-122.5, 37.7],
                  [-122.3, 37.7],
                  [-122.3, 37.85],
                  [-122.5, 37.85],
                  [-122.5, 37.7],
                ],
              ],
            },
            properties: {
              event: 'Flash Flood Warning',
              severity: 'Severe',
              headline: 'Flash Flood Warning for San Francisco',
              areaDesc: 'San Francisco County',
              sent: '2026-11-29T18:00:00Z',
            },
          },
        ],
      },
      37.7749,
      -122.4194,
    );
    expect(nws).toHaveLength(1);
    expect(nws[0].category).toBe('weather');
    expect(nws[0].polygon).toBeDefined();

    const quakes = parseUsgsQuakesGeoJson(
      {
        features: [
          {
            id: 'nc123',
            geometry: { type: 'Point', coordinates: [-122.35, 37.81, 8.2] },
            properties: { mag: 3.4, place: '4 km E of Berkeley, CA', time: Date.now() },
          },
        ],
      },
      37.7749,
      -122.4194,
    );
    expect(quakes).toHaveLength(1);
    expect(quakes[0].category).toBe('quake');

    const tomtom = parseTomTomIncidentsJson(
      {
        incidents: [
          {
            geometry: {
              type: 'LineString',
              coordinates: [
                [-122.42, 37.775],
                [-122.41, 37.778],
              ],
            },
            properties: {
              id: 'tt-1',
              iconCategory: 8,
              magnitudeOfDelay: 3,
              from: 'Market St',
              to: 'Mission St',
              events: [{ description: 'Road closed due to emergency response' }],
            },
          },
        ],
      },
      37.7749,
      -122.4194,
    );
    expect(tomtom).toHaveLength(1);
    expect(tomtom[0].category).toBe('traffic');
    expect(tomtom[0].severity).toBe('severe');

    const custom = parseCustomGeoJson(
      {
        features: [
          {
            id: 'cad-9',
            geometry: { type: 'Point', coordinates: [-122.41, 37.78] },
            properties: { title: 'Water Main Break', description: 'Crew en route' },
          },
        ],
      },
      37.7749,
      -122.4194,
    );
    expect(custom).toHaveLength(1);
    expect(custom[0].category).toBe('custom');
  });
});
