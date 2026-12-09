import * as THREE from 'three';
import type { SeatAvailabilityStatus, SeatDefinition } from '../types/bus.ts';
import { createSeatPlacardTexture } from './proceduralTextures.ts';

export type VisualSeatState = SeatAvailabilityStatus | 'selected';

export interface SeatSharedResources {
  pedestalGeo: THREE.BufferGeometry;
  basePlateGeo: THREE.BufferGeometry;
  cushionGeo: THREE.BufferGeometry;
  backrestGeo: THREE.BufferGeometry;
  headrestGeo: THREE.BufferGeometry;
  armrestGeo: THREE.BufferGeometry;
  footrestGeo: THREE.BufferGeometry;
  placardGeo: THREE.BufferGeometry;
  hitProxyGeo: THREE.BufferGeometry;
  metalMat: THREE.MeshStandardMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  hitProxyMat: THREE.MeshBasicMaterial;
  stateMaterials: Record<
    VisualSeatState,
    {
      primary: THREE.MeshStandardMaterial;
      bolster: THREE.MeshStandardMaterial;
    }
  >;
  dispose: () => void;
}

export interface SeatInstance3D {
  seatNumber: number;
  group: THREE.Group;
  primaryMeshes: THREE.Mesh[];
  bolsterMeshes: THREE.Mesh[];
  hitProxy: THREE.Mesh;
  placardTex: THREE.CanvasTexture;
  placardMat: THREE.MeshBasicMaterial;
  setVisualState: (state: VisualSeatState) => void;
  setHoverHighlight: (hovered: boolean) => void;
}

function createExtrudedProfile(
  width: number,
  points: Array<[number, number]>,
  bevelSize = 0.018,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 4,
  });

  // Rotate so extrusion width runs along X axis, centered at x = 0, facing -Z (front of bus)
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

export function createSeatSharedResources(): SeatSharedResources {
  const basePlateGeo = new THREE.BoxGeometry(0.28, 0.025, 0.34);
  const pedestalGeo = new THREE.CylinderGeometry(0.045, 0.06, 0.24, 10);

  // Ergonomic contoured cushion profile (side profile in Y-Z plane, facing -Z)
  const cushionGeo = createExtrudedProfile(
    0.42,
    [
      [-0.22, 0.0],
      [0.21, 0.0],
      [0.23, 0.08],
      [0.14, 0.11],
      [-0.18, 0.125],
      [-0.24, 0.085],
    ],
    0.02,
  );

  // Ergonomic reclining backrest (slight recline toward +Z)
  const backrestGeo = createExtrudedProfile(
    0.41,
    [
      [0.14, 0.08],
      [0.23, 0.09],
      [0.33, 0.64],
      [0.24, 0.68],
      [0.18, 0.44],
      [0.12, 0.2],
    ],
    0.02,
  );

  // Contoured executive headrest pillow
  const headrestGeo = createExtrudedProfile(
    0.29,
    [
      [0.22, 0.67],
      [0.32, 0.66],
      [0.35, 0.84],
      [0.25, 0.87],
      [0.2, 0.78],
    ],
    0.018,
  );

  // Sculpted armrest
  const armrestGeo = new THREE.BoxGeometry(0.042, 0.045, 0.34);

  // Footrest / calf support bar
  const footrestGeo = new THREE.BoxGeometry(0.36, 0.028, 0.12);

  // Placard plate for seat number & position
  const placardGeo = new THREE.PlaneGeometry(0.22, 0.135);

  // Simplified collision proxy on layer 1 for fast Android raycasting
  const hitProxyGeo = new THREE.BoxGeometry(0.49, 1.06, 0.62);

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.82,
    roughness: 0.24,
  });

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.2,
    roughness: 0.75,
  });

  const hitProxyMat = new THREE.MeshBasicMaterial({
    visible: false,
  });

  const stateMaterials: SeatSharedResources['stateMaterials'] = {
    available: {
      primary: new THREE.MeshStandardMaterial({
        color: 0x10b981,
        roughness: 0.56,
        metalness: 0.06,
      }),
      bolster: new THREE.MeshStandardMaterial({
        color: 0x059669,
        roughness: 0.48,
        metalness: 0.08,
      }),
    },
    selected: {
      primary: new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0x9a3412,
        emissiveIntensity: 0.28,
        roughness: 0.44,
        metalness: 0.08,
      }),
      bolster: new THREE.MeshStandardMaterial({
        color: 0xea580c,
        emissive: 0x7c2d12,
        emissiveIntensity: 0.22,
        roughness: 0.4,
        metalness: 0.1,
      }),
    },
    booked: {
      primary: new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        roughness: 0.62,
        metalness: 0.05,
      }),
      bolster: new THREE.MeshStandardMaterial({
        color: 0x991b1b,
        roughness: 0.55,
        metalness: 0.06,
      }),
    },
    checked_in: {
      primary: new THREE.MeshStandardMaterial({
        color: 0x64748b,
        roughness: 0.66,
        metalness: 0.08,
      }),
      bolster: new THREE.MeshStandardMaterial({
        color: 0x475569,
        roughness: 0.6,
        metalness: 0.1,
      }),
    },
    blocked: {
      primary: new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.78,
        metalness: 0.12,
      }),
      bolster: new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.72,
        metalness: 0.14,
      }),
    },
  };

  return {
    pedestalGeo,
    basePlateGeo,
    cushionGeo,
    backrestGeo,
    headrestGeo,
    armrestGeo,
    footrestGeo,
    placardGeo,
    hitProxyGeo,
    metalMat,
    darkTrimMat,
    hitProxyMat,
    stateMaterials,
    dispose: () => {
      basePlateGeo.dispose();
      pedestalGeo.dispose();
      cushionGeo.dispose();
      backrestGeo.dispose();
      headrestGeo.dispose();
      armrestGeo.dispose();
      footrestGeo.dispose();
      placardGeo.dispose();
      hitProxyGeo.dispose();
      metalMat.dispose();
      darkTrimMat.dispose();
      hitProxyMat.dispose();
      Object.values(stateMaterials).forEach((pair) => {
        pair.primary.dispose();
        pair.bolster.dispose();
      });
    },
  };
}

export function buildExecutiveSeat3D(
  def: SeatDefinition,
  shared: SeatSharedResources,
  maxAnisotropy: number,
  enableShadows: boolean,
): SeatInstance3D {
  const group = new THREE.Group();
  group.name = `seat-${def.number}`;

  // 1. Floor base plate & pedestal (bottom-center pivot at y = 0)
  const basePlate = new THREE.Mesh(shared.basePlateGeo, shared.darkTrimMat);
  basePlate.position.set(0, 0.0125, 0.04);
  group.add(basePlate);

  const pedestal = new THREE.Mesh(shared.pedestalGeo, shared.metalMat);
  pedestal.position.set(0, 0.145, 0.04);
  group.add(pedestal);

  // Seat upper shell sits on pedestal at y = 0.25
  const upperOffsetY = 0.25;

  // 2. Contoured Cushion (primary)
  const cushion = new THREE.Mesh(shared.cushionGeo, shared.stateMaterials.available.primary);
  cushion.position.set(0, upperOffsetY, 0);
  cushion.castShadow = enableShadows;
  cushion.receiveShadow = enableShadows;
  group.add(cushion);

  // 3. Reclining Backrest (primary)
  const backrest = new THREE.Mesh(shared.backrestGeo, shared.stateMaterials.available.primary);
  backrest.position.set(0, upperOffsetY, 0);
  backrest.castShadow = enableShadows;
  backrest.receiveShadow = enableShadows;
  group.add(backrest);

  // 4. Plush Headrest Pillow (bolster)
  const headrest = new THREE.Mesh(shared.headrestGeo, shared.stateMaterials.available.bolster);
  headrest.position.set(0, upperOffsetY, 0);
  headrest.castShadow = enableShadows;
  group.add(headrest);

  // 5. Left & Right Armrests with aluminum support
  const leftArm = new THREE.Mesh(shared.armrestGeo, shared.stateMaterials.available.bolster);
  leftArm.position.set(-0.23, upperOffsetY + 0.23, 0.03);
  leftArm.castShadow = enableShadows;
  group.add(leftArm);

  const rightArm = new THREE.Mesh(shared.armrestGeo, shared.stateMaterials.available.bolster);
  rightArm.position.set(0.23, upperOffsetY + 0.23, 0.03);
  rightArm.castShadow = enableShadows;
  group.add(rightArm);

  // 6. Footrest bar
  const footrest = new THREE.Mesh(shared.footrestGeo, shared.darkTrimMat);
  footrest.position.set(0, 0.12, -0.22);
  footrest.rotation.x = -0.35;
  group.add(footrest);

  // 7. Dual Seat Number & Position Placards (front-facing & rear-facing + top tilted)
  const placardTex = createSeatPlacardTexture(def.label, def.shortPos, maxAnisotropy);
  const placardMat = new THREE.MeshBasicMaterial({
    map: placardTex,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // Front placard on headrest face (facing -Z toward front of bus)
  const frontPlacard = new THREE.Mesh(shared.placardGeo, placardMat);
  frontPlacard.position.set(0, upperOffsetY + 0.77, 0.175);
  frontPlacard.rotation.y = Math.PI;
  group.add(frontPlacard);

  // Back placard on headrest rear (facing +Z toward passengers behind / rear camera)
  const backPlacard = new THREE.Mesh(shared.placardGeo, placardMat);
  backPlacard.position.set(0, upperOffsetY + 0.77, 0.362);
  backPlacard.rotation.x = -0.15;
  group.add(backPlacard);

  // Top-angled placard for bird's-eye / 360 overhead readability
  const topPlacard = new THREE.Mesh(shared.placardGeo, placardMat);
  topPlacard.position.set(0, upperOffsetY + 0.895, 0.29);
  topPlacard.rotation.x = -Math.PI / 2;
  topPlacard.scale.set(0.95, 0.95, 1);
  group.add(topPlacard);

  // 8. Layer-1 touch collision proxy for instant Android picking
  const hitProxy = new THREE.Mesh(shared.hitProxyGeo, shared.hitProxyMat);
  hitProxy.position.set(0, 0.56, 0.04);
  hitProxy.layers.set(1);
  hitProxy.userData.seatNumber = def.number;
  group.add(hitProxy);

  const primaryMeshes = [cushion, backrest];
  const bolsterMeshes = [headrest, leftArm, rightArm];

  let currentState: VisualSeatState = 'available';

  return {
    seatNumber: def.number,
    group,
    primaryMeshes,
    bolsterMeshes,
    hitProxy,
    placardTex,
    placardMat,
    setVisualState: (state: VisualSeatState) => {
      currentState = state;
      const mats = shared.stateMaterials[state];
      for (const m of primaryMeshes) m.material = mats.primary;
      for (const m of bolsterMeshes) m.material = mats.bolster;
      group.position.y = state === 'selected' ? 0.075 : 0.06;
    },
    setHoverHighlight: (hovered: boolean) => {
      if (currentState === 'selected') {
        group.scale.setScalar(hovered ? 1.03 : 1.015);
      } else {
        group.scale.setScalar(hovered ? 1.025 : 1.0);
      }
    },
  };
}
