import * as THREE from 'three';
import {
  TOTAL_SEATS,
  generateSeatDefinitions,
  getLayoutColumnMeta,
} from '../constants/busConfig.ts';
import type { SeatLayoutType } from '../types/bus.ts';
import {
  createAisleCarpetTexture,
  createContactShadowTexture,
  createLedDestinationTexture,
  createWoodFloorTexture,
  drawLedDestinationCanvas,
} from './proceduralTextures.ts';
import {
  buildExecutiveSeat3D,
  createSeatSharedResources,
  type SeatInstance3D,
} from './seatBuilder.ts';

// Default Row Z coordinates for 5 rows (front of bus at -Z, rear at +Z)
const ROW_Z = [-2.35, -1.05, 0.25, 1.55, 2.85];
// Column X presets per layout
const COL_X_MAP: Record<SeatLayoutType, number[]> = {
  '2-2': [-0.9, -0.4, 0.4, 0.9],
  '2-1': [-0.9, -0.4, 0.72],
  '1-2': [-0.72, 0.4, 0.9],
};

export interface CoachSceneObjects {
  root: THREE.Group;
  roofGroup: THREE.Group;
  seats: SeatInstance3D[];
  hitProxies: THREE.Mesh[];
  setRoofOpen: (open: boolean) => void;
  setRouteLabel: (label: string) => void;
  dispose: () => void;
}

export function buildExecutiveCoach(
  maxAnisotropy: number,
  enableShadows: boolean,
  isSoftwareGl: boolean,
  seatCount = TOTAL_SEATS,
  seatLayout: SeatLayoutType = '2-2',
): CoachSceneObjects {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Materials for luxury Malaysian Executive Coach interior & body
  const exteriorPaintMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x162238,
      metalness: 0.72,
      roughness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    }),
  );

  const exteriorAccentMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf97316,
      metalness: 0.35,
      roughness: 0.32,
    }),
  );

  const chromeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xdbe4ee,
      metalness: 0.9,
      roughness: 0.16,
    }),
  );

  const interiorWallMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.78,
      metalness: 0.05,
    }),
  );

  const ceilingLinerMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.72,
      metalness: 0.04,
    }),
  );

  const curtainMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.88,
      metalness: 0.02,
    }),
  );

  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x8ec5fc,
      metalness: 0.05,
      roughness: 0.06,
      transparent: true,
      opacity: isSoftwareGl ? 0.24 : 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const coveLedMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff3d6,
      emissive: 0xfbbf24,
      emissiveIntensity: 1.6,
      roughness: 0.3,
    }),
  );

  const aisleLedMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.4,
      roughness: 0.3,
    }),
  );

  const woodTex = track(createWoodFloorTexture(maxAnisotropy));
  const woodFloorMat = track(
    new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.45,
      metalness: 0.08,
    }),
  );

  const carpetTex = track(createAisleCarpetTexture(maxAnisotropy));
  const aisleCarpetMat = track(
    new THREE.MeshStandardMaterial({
      map: carpetTex,
      roughness: 0.9,
      metalness: 0.02,
    }),
  );

  // 1. Showroom Ground & Soft Radial Contact Shadow (coach bottom sits at y = -0.62 chassis bottom, cabin floor at y = 0)
  const showroomFloorGeo = track(new THREE.CircleGeometry(14, 48));
  const showroomFloorMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      roughness: 0.65,
      metalness: 0.2,
    }),
  );
  const showroomFloor = new THREE.Mesh(showroomFloorGeo, showroomFloorMat);
  showroomFloor.rotation.x = -Math.PI / 2;
  showroomFloor.position.y = -0.68;
  showroomFloor.receiveShadow = enableShadows;
  root.add(showroomFloor);

  const shadowTex = track(createContactShadowTexture());
  const shadowGeo = track(new THREE.PlaneGeometry(4.4, 11.4));
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    }),
  );
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, -0.66, 0);
  root.add(contactShadow);

  // 2. Cabin Floor & Raised Executive Seat Platforms (offset by 0.06m so zero Z-fighting)
  const mainDeckGeo = track(new THREE.BoxGeometry(2.5, 0.14, 9.2));
  const mainDeck = new THREE.Mesh(mainDeckGeo, interiorWallMat);
  mainDeck.position.set(0, -0.07, 0);
  mainDeck.receiveShadow = enableShadows;
  root.add(mainDeck);

  // Center aisle carpet
  const aisleGeo = track(new THREE.BoxGeometry(0.42, 0.02, 7.6));
  const aisle = new THREE.Mesh(aisleGeo, aisleCarpetMat);
  aisle.position.set(0, 0.01, 0.25);
  aisle.receiveShadow = enableShadows;
  root.add(aisle);

  // Raised wood-laminate platforms under left & right seats
  const platformGeo = track(new THREE.BoxGeometry(1.02, 0.06, 7.2));
  const leftPlatform = new THREE.Mesh(platformGeo, woodFloorMat);
  leftPlatform.position.set(-0.71, 0.03, 0.45);
  leftPlatform.receiveShadow = enableShadows;
  root.add(leftPlatform);

  const rightPlatform = new THREE.Mesh(platformGeo, woodFloorMat);
  rightPlatform.position.set(0.71, 0.03, 0.45);
  rightPlatform.receiveShadow = enableShadows;
  root.add(rightPlatform);

  // Aisle guide LED strips
  const aisleLedGeo = track(new THREE.BoxGeometry(0.025, 0.018, 7.1));
  const leftAisleLed = new THREE.Mesh(aisleLedGeo, aisleLedMat);
  leftAisleLed.position.set(-0.205, 0.065, 0.45);
  root.add(leftAisleLed);

  const rightAisleLed = new THREE.Mesh(aisleLedGeo, aisleLedMat);
  rightAisleLed.position.set(0.205, 0.065, 0.45);
  root.add(rightAisleLed);

  // 3. Exterior Lower Coach Skirt, Front/Rear Fascia & Wheels
  const skirtSideGeo = track(new THREE.BoxGeometry(0.08, 0.84, 9.2));
  const leftSkirt = new THREE.Mesh(skirtSideGeo, exteriorPaintMat);
  leftSkirt.position.set(-1.25, -0.1, 0);
  leftSkirt.castShadow = enableShadows;
  root.add(leftSkirt);

  const rightSkirt = new THREE.Mesh(skirtSideGeo, exteriorPaintMat);
  rightSkirt.position.set(1.25, -0.1, 0);
  rightSkirt.castShadow = enableShadows;
  root.add(rightSkirt);

  // Orange executive racing stripe along exterior sides
  const stripeGeo = track(new THREE.BoxGeometry(0.09, 0.08, 8.9));
  const leftStripe = new THREE.Mesh(stripeGeo, exteriorAccentMat);
  leftStripe.position.set(-1.255, 0.14, 0);
  root.add(leftStripe);

  const rightStripe = new THREE.Mesh(stripeGeo, exteriorAccentMat);
  rightStripe.position.set(1.255, 0.14, 0);
  root.add(rightStripe);

  // Front Bumper & Nose
  const frontNoseGeo = track(new THREE.BoxGeometry(2.54, 0.86, 0.42));
  const frontNose = new THREE.Mesh(frontNoseGeo, exteriorPaintMat);
  frontNose.position.set(0, -0.09, -4.48);
  frontNose.castShadow = enableShadows;
  root.add(frontNose);

  // Front Headlights
  const headlightGeo = track(new THREE.BoxGeometry(0.36, 0.12, 0.06));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe0f2fe,
      emissiveIntensity: 2.0,
    }),
  );
  const hlLeft = new THREE.Mesh(headlightGeo, headlightMat);
  hlLeft.position.set(-0.92, -0.16, -4.69);
  root.add(hlLeft);
  const hlRight = new THREE.Mesh(headlightGeo, headlightMat);
  hlRight.position.set(0.92, -0.16, -4.69);
  root.add(hlRight);

  // Rear Bumper & Taillights
  const rearNose = new THREE.Mesh(frontNoseGeo, exteriorPaintMat);
  rearNose.position.set(0, -0.09, 4.48);
  rearNose.castShadow = enableShadows;
  root.add(rearNose);

  const taillightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 1.8,
    }),
  );
  const tlLeft = new THREE.Mesh(headlightGeo, taillightMat);
  tlLeft.position.set(-0.92, 0.08, 4.69);
  root.add(tlLeft);
  const tlRight = new THREE.Mesh(headlightGeo, taillightMat);
  tlRight.position.set(0.92, 0.08, 4.69);
  root.add(tlRight);

  // Wheels (4 coach wheels with alloy rims)
  const tireGeo = track(new THREE.CylinderGeometry(0.42, 0.42, 0.28, 24));
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = track(new THREE.CylinderGeometry(0.24, 0.24, 0.3, 16));
  rimGeo.rotateZ(Math.PI / 2);
  const tireMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.88,
      metalness: 0.05,
    }),
  );

  const wheelPositions: Array<[number, number, number]> = [
    [-1.16, -0.26, -2.95],
    [1.16, -0.26, -2.95],
    [-1.16, -0.26, 2.65],
    [1.16, -0.26, 2.65],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(wx, wy, wz);
    tire.castShadow = enableShadows;
    root.add(tire);

    const rim = new THREE.Mesh(rimGeo, chromeMat);
    rim.position.set(wx, wy, wz);
    root.add(rim);
  }

  // 4. Side Coach Pillars, Luxury Curtains & Panoramic Tinted Windows
  const pillarGeo = track(new THREE.BoxGeometry(0.08, 1.56, 0.14));
  const curtainGeo = track(new THREE.BoxGeometry(0.05, 1.08, 0.2));
  const pillarZs = [-3.9, -2.6, -1.3, 0.0, 1.3, 2.6, 3.9, 4.52];

  for (const pz of pillarZs) {
    const lp = new THREE.Mesh(pillarGeo, interiorWallMat);
    lp.position.set(-1.22, 1.06, pz);
    root.add(lp);

    const rp = new THREE.Mesh(pillarGeo, interiorWallMat);
    rp.position.set(1.22, 1.06, pz);
    root.add(rp);

    if (pz > -3.5 && pz < 4.2) {
      const lc = new THREE.Mesh(curtainGeo, curtainMat);
      lc.position.set(-1.16, 1.06, pz + 0.14);
      root.add(lc);

      const rc = new THREE.Mesh(curtainGeo, curtainMat);
      rc.position.set(1.16, 1.06, pz + 0.14);
      root.add(rc);
    }
  }

  // Panoramic side glass panes
  const sideGlassGeo = track(new THREE.PlaneGeometry(8.4, 1.16));
  const leftGlass = new THREE.Mesh(sideGlassGeo, glassMat);
  leftGlass.position.set(-1.23, 1.08, 0.25);
  leftGlass.rotation.y = Math.PI / 2;
  leftGlass.renderOrder = 5;
  root.add(leftGlass);

  const rightGlass = new THREE.Mesh(sideGlassGeo, glassMat);
  rightGlass.position.set(1.23, 1.08, 0.25);
  rightGlass.rotation.y = -Math.PI / 2;
  rightGlass.renderOrder = 5;
  root.add(rightGlass);

  // Front panoramic windshield & rear window
  const frontGlassGeo = track(new THREE.PlaneGeometry(2.38, 1.38));
  const frontGlass = new THREE.Mesh(frontGlassGeo, glassMat);
  frontGlass.position.set(0, 1.08, -4.52);
  frontGlass.rotation.x = 0.08;
  frontGlass.renderOrder = 5;
  root.add(frontGlass);

  const rearWallGeo = track(new THREE.BoxGeometry(2.44, 0.56, 0.08));
  const rearLowerWall = new THREE.Mesh(rearWallGeo, interiorWallMat);
  rearLowerWall.position.set(0, 0.62, 4.52);
  root.add(rearLowerWall);

  const rearGlassGeo = track(new THREE.PlaneGeometry(2.26, 0.92));
  const rearGlass = new THREE.Mesh(rearGlassGeo, glassMat);
  rearGlass.position.set(0, 1.36, 4.52);
  rearGlass.renderOrder = 5;
  root.add(rearGlass);

  // 5. Driver Cockpit (Front Left -X, facing -Z forward toward windshield) + Digital LED Destination Board
  const dashGeo = track(new THREE.BoxGeometry(0.84, 0.58, 0.50));
  const dash = new THREE.Mesh(dashGeo, interiorWallMat);
  dash.position.set(-0.52, 0.32, -4.12);
  root.add(dash);

  // Instrument cluster hood on top of dashboard (facing driver at +Z)
  const gaugeHood = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.42, 0.14, 0.22)),
    exteriorPaintMat,
  );
  gaugeHood.position.set(-0.54, 0.64, -4.02);
  root.add(gaugeHood);

  // Steering wheel & column (front left -X, angled toward driver seat at z = -3.38)
  const colGeo = track(new THREE.CylinderGeometry(0.035, 0.045, 0.52, 12));
  const steeringCol = new THREE.Mesh(colGeo, chromeMat);
  steeringCol.position.set(-0.54, 0.68, -3.90);
  steeringCol.rotation.x = 0.65;
  root.add(steeringCol);

  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.position.set(-0.54, 0.86, -3.72);
  steeringWheelGroup.rotation.x = 0.95;
  const wheelRimGeo = track(new THREE.TorusGeometry(0.19, 0.022, 10, 24));
  const steeringRim = new THREE.Mesh(wheelRimGeo, tireMat);
  steeringWheelGroup.add(steeringRim);
  const wheelHub = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 16)),
    interiorWallMat,
  );
  wheelHub.rotation.x = Math.PI / 2;
  steeringWheelGroup.add(wheelHub);
  const wheelSpokeH = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.36, 0.028, 0.02)),
    chromeMat,
  );
  steeringWheelGroup.add(wheelSpokeH);
  const wheelSpokeV = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.028, 0.18, 0.02)),
    chromeMat,
  );
  wheelSpokeV.position.set(0, -0.09, 0);
  steeringWheelGroup.add(wheelSpokeV);
  root.add(steeringWheelGroup);

  // Ergonomic forward-facing Driver Seat (front left -X, facing -Z forward like all passengers)
  const driverSeatGroup = new THREE.Group();
  driverSeatGroup.name = 'driver-seat';
  driverSeatGroup.position.set(-0.54, 0, -3.38);

  const driverUpholsteryMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3b495e,
      roughness: 0.55,
      metalness: 0.08,
    }),
  );
  const driverShellMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.72,
      metalness: 0.15,
    }),
  );

  const driverPedestal = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.06, 0.09, 0.26, 12)),
    chromeMat,
  );
  driverPedestal.position.set(0, 0.13, 0.04);
  driverSeatGroup.add(driverPedestal);

  // Contoured driver cushion extending forward toward -Z (steering wheel)
  const driverCushion = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.46, 0.12, 0.48)),
    driverUpholsteryMat,
  );
  driverCushion.position.set(0, 0.30, -0.02);
  driverCushion.castShadow = enableShadows;
  driverSeatGroup.add(driverCushion);

  // Front bolster lip on -Z edge so front orientation is unmistakable
  const driverFrontBolster = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.46, 0.10, 0.10)),
    exteriorAccentMat,
  );
  driverFrontBolster.position.set(0, 0.31, -0.23);
  driverSeatGroup.add(driverFrontBolster);

  // Reclining backrest on +Z rear side (open front faces -Z)
  const driverBack = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.44, 0.68, 0.10)),
    driverUpholsteryMat,
  );
  driverBack.position.set(0, 0.68, 0.22);
  driverBack.rotation.x = 0.12;
  driverBack.castShadow = enableShadows;
  driverSeatGroup.add(driverBack);

  // Dark rigid rear shell on +Z side of driver backrest (visible from Belakang view)
  const driverBackShell = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.43, 0.66, 0.03)),
    driverShellMat,
  );
  driverBackShell.position.set(0, 0.68, 0.28);
  driverBackShell.rotation.x = 0.12;
  driverSeatGroup.add(driverBackShell);

  // Contoured driver headrest on +Z top of backrest
  const driverHeadrest = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.28, 0.22, 0.11)),
    driverUpholsteryMat,
  );
  driverHeadrest.position.set(0, 1.10, 0.25);
  driverSeatGroup.add(driverHeadrest);

  // Driver armrests extending forward toward -Z
  const driverArmGeo = track(new THREE.BoxGeometry(0.045, 0.045, 0.32));
  const driverArmL = new THREE.Mesh(driverArmGeo, driverShellMat);
  driverArmL.position.set(-0.24, 0.50, 0.02);
  driverSeatGroup.add(driverArmL);
  const driverArmR = new THREE.Mesh(driverArmGeo, driverShellMat);
  driverArmR.position.set(0.24, 0.50, 0.02);
  driverSeatGroup.add(driverArmR);

  root.add(driverSeatGroup);

  // Acrylic modesty partition behind cockpit (compact height so driver backrest + headrest remain visible from Belakang)
  const partitionFrame = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.86, 0.58, 0.04)),
    interiorWallMat,
  );
  partitionFrame.position.set(-0.54, 0.35, -2.88);
  root.add(partitionFrame);

  const partitionGlass = new THREE.Mesh(
    track(new THREE.PlaneGeometry(0.82, 0.52)),
    glassMat,
  );
  partitionGlass.position.set(-0.54, 0.90, -2.88);
  partitionGlass.renderOrder = 6;
  root.add(partitionGlass);

  // Front LED Destination Board (`M3CAR BUS · LABUAN — KALIDERES`) readable both inside and outside front windshield
  const ledTex = track(createLedDestinationTexture(maxAnisotropy));
  const ledMat = track(
    new THREE.MeshBasicMaterial({
      map: ledTex,
    }),
  );
  const ledBoard = new THREE.Mesh(track(new THREE.BoxGeometry(1.56, 0.28, 0.08)), interiorWallMat);
  ledBoard.position.set(0, 1.78, -4.35);
  root.add(ledBoard);

  const ledFace = new THREE.Mesh(track(new THREE.PlaneGeometry(1.48, 0.23)), ledMat);
  ledFace.position.set(0, 1.78, -4.305);
  root.add(ledFace);

  const ledFaceFront = new THREE.Mesh(track(new THREE.PlaneGeometry(1.48, 0.23)), ledMat);
  ledFaceFront.position.set(0, 1.78, -4.395);
  ledFaceFront.rotation.y = Math.PI;
  root.add(ledFaceFront);

  // Front entrance door & stairwell highlight on left front (-X), right beside the driver
  const stepGlow = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.40, 0.03, 0.56)),
    exteriorAccentMat,
  );
  stepGlow.position.set(-0.98, 0.02, -3.55);
  root.add(stepGlow);

  const doorFrameGeo = track(new THREE.BoxGeometry(0.035, 1.48, 0.05));
  const doorPostFront = new THREE.Mesh(doorFrameGeo, chromeMat);
  doorPostFront.position.set(-1.21, 0.76, -3.83);
  root.add(doorPostFront);
  const doorPostRear = new THREE.Mesh(doorFrameGeo, chromeMat);
  doorPostRear.position.set(-1.21, 0.76, -3.27);
  root.add(doorPostRear);

  // 6. Overhead Luggage Racks & Roof Group (can toggle between open cutaway & full roof)
  const roofGroup = new THREE.Group();

  const rackGeo = track(new THREE.BoxGeometry(0.46, 0.05, 7.6));
  const leftRack = new THREE.Mesh(rackGeo, interiorWallMat);
  leftRack.position.set(-0.96, 1.66, 0.35);
  roofGroup.add(leftRack);

  const rightRack = new THREE.Mesh(rackGeo, interiorWallMat);
  rightRack.position.set(0.96, 1.66, 0.35);
  roofGroup.add(rightRack);

  // Cove LED lights under overhead luggage racks
  const coveGeo = track(new THREE.BoxGeometry(0.04, 0.025, 7.5));
  const leftCove = new THREE.Mesh(coveGeo, coveLedMat);
  leftCove.position.set(-0.74, 1.63, 0.35);
  roofGroup.add(leftCove);

  const rightCove = new THREE.Mesh(coveGeo, coveLedMat);
  rightCove.position.set(0.74, 1.63, 0.35);
  roofGroup.add(rightCove);

  // Full roof canopy panel (semi-transparent glass in cutaway mode, solid in closed mode)
  const roofCanopyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.3,
      metalness: 0.4,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const roofCanopy = new THREE.Mesh(
    track(new THREE.BoxGeometry(2.5, 0.08, 9.1)),
    roofCanopyMat,
  );
  roofCanopy.position.set(0, 1.98, 0);
  roofCanopy.renderOrder = 7;
  roofGroup.add(roofCanopy);

  // Roof ceiling liner ribs
  const ribGeo = track(new THREE.BoxGeometry(2.42, 0.04, 0.08));
  for (const rz of [-3.6, -1.8, 0.0, 1.8, 3.6]) {
    const rib = new THREE.Mesh(ribGeo, ceilingLinerMat);
    rib.position.set(0, 1.93, rz);
    roofGroup.add(rib);
  }

  root.add(roofGroup);

  // 7. Build Executive 3D Seats dynamically (default 20 seats in 2-2 executive layout)
  const seatShared = createSeatSharedResources();
  const seats: SeatInstance3D[] = [];
  const hitProxies: THREE.Mesh[] = [];
  const defs = generateSeatDefinitions(seatCount, seatLayout);
  const { colsPerRow } = getLayoutColumnMeta(seatLayout);
  const totalRows = Math.max(1, Math.ceil(defs.length / colsPerRow));
  const colXs = COL_X_MAP[seatLayout] ?? COL_X_MAP['2-2'];

  for (const def of defs) {
    const seat = buildExecutiveSeat3D(def, seatShared, maxAnisotropy, enableShadows);
    let z: number;
    if (totalRows <= 5) {
      z = ROW_Z[def.row - 1] ?? 2.85;
    } else {
      const span = 5.75; // from -2.45 to +3.30
      const step = span / Math.max(1, totalRows - 1);
      z = -2.45 + (def.row - 1) * step;
    }
    const x = colXs[def.colIndex] ?? 0;
    seat.group.position.set(x, 0.06, z);
    root.add(seat.group);

    seats.push(seat);
    hitProxies.push(seat.hitProxy);
  }

  return {
    root,
    roofGroup,
    seats,
    hitProxies,
    setRoofOpen: (open: boolean) => {
      if (open) {
        roofCanopyMat.opacity = 0.1;
        roofCanopyMat.transparent = true;
        roofCanopyMat.depthWrite = false;
        leftRack.visible = true;
        rightRack.visible = true;
        roofCanopy.visible = false;
      } else {
        roofCanopy.visible = true;
        roofCanopyMat.opacity = 0.96;
        roofCanopyMat.transparent = false;
        roofCanopyMat.depthWrite = true;
      }
      roofCanopyMat.needsUpdate = true;
    },
    setRouteLabel: (label: string) => {
      const canvas = ledTex.image as HTMLCanvasElement | undefined;
      if (canvas) {
        drawLedDestinationCanvas(canvas, label);
        ledTex.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const s of seats) {
        s.placardTex.dispose();
        s.placardMat.dispose();
      }
      seatShared.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
