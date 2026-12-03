import { describe, expect, it } from 'vitest';
import {
  parseCaltransLcsJson,
  parseCustomGeoJson,
  parseFaaTfrsGeoJson,
  parseKingCountyRoadAlertsGeoJson,
  parseNwsAlertsGeoJson,
  parseOpenMeteoAqiJson,
  parsePseOutagesJson,
  parseSeattleFire911Json,
  parseTomTomIncidentsJson,
  parseUsgsQuakesGeoJson,
  parseWsdotAlertsGeoJson,
  pickCaltransDistrict,
} from '../src/incidents/incidentsService.ts';
import { scannerLinksForCoords } from '../src/incidents/scannerLinks.ts';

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

  it('parses Eastside WA feeds: WSDOT highway alerts/closures, King County roads, and PSE power outages', () => {
    // Center in Issaquah / Bellevue Eastside
    const eastLat = 47.5301;
    const eastLon = -122.0326;

    const wsdot = parseWsdotAlertsGeoJson(
      {
        features: [
          {
            id: 5001,
            geometry: {
              type: 'LineString',
              coordinates: [
                [-121.935, 47.52],
                [-121.931, 47.525],
                [-121.927, 47.53],
              ],
            },
            properties: {
              OBJECTID: 5001,
              Road: 'I-90',
              RoadDirection: 'Eastbound',
              EventCategoryDescription: 'Collision',
              HeadlineMessage:
                'Blocking collision near Preston exit. See <a href="https://wsdot.wa.gov/travel">WSDOT Map</a>.',
              RoadClosedFlag: 1,
              LastModifiedDate: Date.now(),
            },
          },
        ],
      },
      eastLat,
      eastLon,
      true,
    );
    expect(wsdot).toHaveLength(1);
    expect(wsdot[0].category).toBe('traffic');
    expect(wsdot[0].severity).toBe('severe');
    expect(wsdot[0].polyline).toHaveLength(3);
    expect(wsdot[0].summary).not.toContain('<a');
    expect(wsdot[0].url).toBe('https://wsdot.wa.gov/travel');

    const kc = parseKingCountyRoadAlertsGeoJson(
      {
        features: [
          {
            id: 650822,
            geometry: {
              type: 'LineString',
              coordinates: [
                [-122.08, 47.74],
                [-122.07, 47.742],
              ],
            },
            properties: {
              'roads.CurrentClosures_View.ClosureID': 2807,
              'roads.CurrentClosures_View.ClosureName': 'NE 165th St',
              'roads.CurrentClosures_View.Community': 'Cottage Lake',
              'roads.CurrentClosures_View.ClosureReason': 'Water over roadway',
              'roads.CurrentClosures_View.StatusID': 1,
              'roads.CurrentClosures_View.StatusOther': 'This road is closed to the public.',
            },
          },
        ],
      },
      eastLat,
      eastLon,
    );
    expect(kc).toHaveLength(1);
    expect(kc[0].severity).toBe('severe');
    expect(kc[0].title).toContain('Cottage Lake');
    expect(kc[0].polyline).toHaveLength(2);

    const pse = parsePseOutagesJson(
      {
        PseMap: [
          {
            DataProvider: {
              Attributes: [
                { RefName: 'Customers impacted', Value: '84' },
                { RefName: 'Status', Value: 'Crew onsite' },
                { RefName: 'Cause', Value: 'Trees / vegetation' },
                { RefName: 'Est. Restoration time', Value: '11/29 09:30 PM' },
              ],
              PointOfInterest: {
                Latitude: '47.61439',
                Longitude: '-122.17590',
                Title: 'Bellevue',
                Id: 'INC1135511839',
              },
            },
            Polygon: [
              { Latitude: '47.614', Longitude: '-122.176' },
              { Latitude: '47.615', Longitude: '-122.175' },
              { Latitude: '47.613', Longitude: '-122.174' },
            ],
          },
        ],
      },
      eastLat,
      eastLon,
    );
    expect(pse).toHaveLength(1);
    expect(pse[0].category).toBe('power');
    expect(pse[0].severity).toBe('severe');
    expect(pse[0].title).toContain('Bellevue');
    expect(pse[0].polygon?.[0]).toHaveLength(4);
  });

  it('parses FAA TFR polygons, Open-Meteo AQI/smoke readings, and regional OpenMHz/Broadcastify scanner links', () => {
    const tfrs = parseFaaTfrsGeoJson(
      {
        features: [
          {
            id: 'tfr-1',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-122.36, 47.59],
                  [-122.3, 47.59],
                  [-122.3, 47.64],
                  [-122.36, 47.64],
                  [-122.36, 47.59],
                ],
              ],
            },
            properties: {
              NOTAM_KEY: '6/1234',
              TITLE: 'VIP Security Airspace Restriction',
              TYPE_CODE: 'VIP',
              STATE: 'WA',
            },
          },
        ],
      },
      47.61,
      -122.33,
    );
    expect(tfrs).toHaveLength(1);
    expect(tfrs[0].category).toBe('tfr');
    expect(tfrs[0].severity).toBe('severe');
    expect(tfrs[0].polygon).toBeDefined();

    const env = parseOpenMeteoAqiJson({ current: { us_aqi: 138, pm2_5: 50.4 } });
    expect(env?.aqi?.value).toBe(138);
    expect(env?.aqi?.category).toBe('Unhealthy for Sensitive Groups');
    expect(env?.aqi?.pm25).toBe(50.4);

    const seaLinks = scannerLinksForCoords(47.61, -122.2);
    expect(seaLinks.some((l) => l.provider === 'openmhz' && l.url.includes('psern'))).toBe(true);
    expect(seaLinks.some((l) => l.provider === 'broadcastify' && l.url.includes('2974'))).toBe(true);

    const genericLinks = scannerLinksForCoords(41.88, -87.63);
    expect(genericLinks).toHaveLength(2);
  });
});
