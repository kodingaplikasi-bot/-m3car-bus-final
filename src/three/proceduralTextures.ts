import * as THREE from 'three';

export function createWoodFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3b2b20';
  ctx.fillRect(0, 0, 512, 512);

  // Wood planks
  const plankCount = 8;
  const plankW = 512 / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const shade = (i % 3) * 6 - 6;
    ctx.fillStyle = `rgb(${59 + shade}, ${43 + shade}, ${32 + shade})`;
    ctx.fillRect(i * plankW, 0, plankW - 2, 512);

    // Subtle grain streaks
    ctx.strokeStyle = 'rgba(20, 12, 8, 0.25)';
    ctx.lineWidth = 1;
    for (let g = 0; g < 16; g++) {
      const gx = i * plankW + 4 + ((g * 17) % (plankW - 8));
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx + ((g % 2 === 0 ? 1 : -1) * 3), 512);
      ctx.stroke();
    }

    // Plank seam
    ctx.fillStyle = '#1f1610';
    ctx.fillRect((i + 1) * plankW - 2, 0, 2, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 6);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createAisleCarpetTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#182234';
  ctx.fillRect(0, 0, 256, 512);

  // Subtle woven herringbone pattern
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  for (let y = 0; y < 512; y += 8) {
    for (let x = 0; x < 256; x += 8) {
      if (((x + y) / 8) % 2 === 0) {
        ctx.fillRect(x, y, 4, 4);
      }
    }
  }

  // Side trim lines
  ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
  ctx.fillRect(8, 0, 3, 512);
  ctx.fillRect(245, 0, 3, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 5);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createSeatPlacardTexture(
  seatLabel: string,
  shortPos: string,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  // Sleek dark brushed plate
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 160);

  // Outer metallic border
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 244, 148);

  // Seat number
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 74px "Outfit", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(seatLabel, 128, 66);

  // Seat position label
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(shortPos, 128, 124);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function drawLedDestinationCanvas(
  canvas: HTMLCanvasElement,
  routeLabel = 'LABUAN  →  KALIDERES',
): void {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#050811';
  ctx.fillRect(0, 0, 1024, 192);

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 1012, 180);

  ctx.fillStyle = '#f97316';
  ctx.font = 'bold 54px "Outfit", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('M3CAR BUS', 512, 66);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '600 38px "JetBrains Mono", monospace';
  ctx.fillText(routeLabel, 512, 132);
}

export function createLedDestinationTexture(
  maxAnisotropy: number,
  routeLabel = 'LABUAN  →  KALIDERES',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  drawLedDestinationCanvas(canvas, routeLabel);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(128, 256, 20, 128, 256, 230);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
