import { describe, expect, it } from 'vitest';
import {
  isAllowedCameraMediaUrl,
  parseCaltransCctvJson,
  parseSdotCamerasJson,
  parseWsdotCamerasGeoJson,
} from '../src/cameras/trafficCamerasService.ts';

describe('TrafficCamerasService parsers & allowlist', () => {
  it('parses WSDOT ArcGIS camera GeoJSON', () => {
    const cams = parseWsdotCamerasGeoJson(
      {
        features: [
          {
            id: 42,
            geometry: { type: 'Point', coordinates: [-122.192, 47.614] },
            properties: {
              CameraID: 1094,
              CameraTitle: 'I-405 at NE 8th St',
              ImageURL: 'https://images.wsdot.wa.gov/nw/405vc01342.jpg',
              CompassDirection: 'N',
              RoadName: 'I-405',
            },
          },
        ],
      },
      47.61,
      -122.2,
    );
    expect(cams).toHaveLength(1);
    expect(cams[0].id).toBe('wsdot-cam:1094');
    expect(cams[0].name).toBe('I-405 at NE 8th St');
    expect(cams[0].direction).toBe('N');
    expect(cams[0].imageUrl).toContain('images.wsdot.wa.gov');
  });

  it('parses SDOT camera JSON and Caltrans CCTV JSON with HLS streams', () => {
    const sdot = parseSdotCamerasJson(
      [
        {
          camcode: 'ELLIOTT_BROAD',
          cameralabel: 'Elliott Ave & Broad St',
          ownershipcd: 'SDOT',
          xpos: '-122.354',
          ypos: '47.617',
          imageurl: { url: 'https://www.seattle.gov/trafficcams/images/Elliott_Broad.jpg' },
        },
      ],
      47.61,
      -122.35,
    );
    expect(sdot).toHaveLength(1);
    expect(sdot[0].name).toBe('Elliott Ave & Broad St');

    const caltrans = parseCaltransCctvJson(
      {
        data: [
          {
            cctv: {
              index: '4-101',
              inService: 'true',
              location: {
                locationName: 'US-101 at Cesar Chavez',
                latitude: '37.749',
                longitude: '-122.405',
                route: 'US-101',
                direction: 'North',
              },
              imageData: {
                streamingVideoURL: 'https://wzmedia.dot.ca.gov/D4/101.stream/playlist.m3u8',
                static: {
                  currentImageURL: 'https://cwwp2.dot.ca.gov/data/d4/cctv/image/tv101.jpg',
                },
              },
            },
          },
        ],
      },
      37.77,
      -122.41,
    );
    expect(caltrans).toHaveLength(1);
    expect(caltrans[0].streamUrl).toContain('.m3u8');
    expect(caltrans[0].imageUrl).toContain('cwwp2.dot.ca.gov');
  });

  it('enforces strict DOT hostname allowlist on proxy URLs', () => {
    expect(isAllowedCameraMediaUrl('https://images.wsdot.wa.gov/nw/cam1.jpg')).toBe(true);
    expect(isAllowedCameraMediaUrl('https://cwwp2.dot.ca.gov/data/d4/cctv/image/a.jpg')).toBe(true);
    expect(isAllowedCameraMediaUrl('http://127.0.0.1:4310/api/state')).toBe(false);
    expect(isAllowedCameraMediaUrl('https://evil.example.com/ssrf.jpg')).toBe(false);
    expect(isAllowedCameraMediaUrl('file:///etc/passwd')).toBe(false);
  });
});
