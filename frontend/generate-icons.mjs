// Generate PWA icons from SVG using node:child_process + sips
// sips can convert but can't scale from SVG. Use a different approach:
// Create a simple canvas-based PNG using raw bytes.

import { writeFileSync } from 'fs';
import { execSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Generate a simple PNG file with a teal circle on dark background
// This is a minimal valid PNG with a single IDAT chunk
function createSimplePNG(size) {
  // Use a different approach: create an HTML file that generates the icon, 
  // then use pup or similar. But since we don't have those, let's create
  // a minimal valid PNG manually.
  
  // Actually, let's use sips which is available on macOS
  // First create a TIFF, then convert to PNG via sips
  
  // Simplest approach: use Python with PIL if available, otherwise
  // create a minimal PNG
  return null;
}

// Try using Python to generate icons
try {
  const script = `
from PIL import Image, ImageDraw, ImageFont
import math, os

def create_icon(size):
    img = Image.new('RGBA', (size, size), (10, 22, 40, 255))
    draw = ImageDraw.Draw(img)
    
    # Background rounded rect
    draw.rounded_rectangle([0, 0, size-1, size-1], radius=int(size*0.125), fill=(10, 22, 40, 255))
    
    # Outer ring
    cx, cy = size//2, size//2
    r_outer = int(size * 0.35)
    r_inner = int(size * 0.14)
    
    # Glow circle
    for i in range(r_outer, 0, -1):
        alpha = int(255 * (1 - i/r_outer) * 0.15)
        draw.ellipse([cx-i, cy-i, cx+i, cy+i], fill=(0, 229, 255, alpha))
    
    # Core circle
    r_core = int(size * 0.2)
    draw.ellipse([cx-r_core, cy-r_core, cx+r_core, cy+r_core], fill=(0, 229, 255, 80), outline=(0, 229, 255, 200), width=max(1, int(size*0.006)))
    
    # Inner ring
    r_ring = int(size * 0.14)
    draw.ellipse([cx-r_ring, cy-r_ring, cx+r_ring, cy+r_ring], outline=(0, 229, 255, 180), width=max(1, int(size*0.004)))
    
    # HUD corner marks
    corner_len = int(size * 0.08)
    corner_offset = int(size * 0.12)
    lw = max(1, int(size * 0.004))
    # Top-left
    draw.line([corner_offset, corner_offset+corner_len, corner_offset, corner_offset], fill=(0, 229, 255, 150), width=lw)
    draw.line([corner_offset, corner_offset, corner_offset+corner_len, corner_offset], fill=(0, 229, 255, 150), width=lw)
    # Top-right
    x2 = size - corner_offset
    draw.line([x2, corner_offset+corner_len, x2, corner_offset], fill=(0, 229, 255, 150), width=lw)
    draw.line([x2, corner_offset, x2-corner_len, corner_offset], fill=(0, 229, 255, 150), width=lw)
    # Bottom-left
    y2 = size - corner_offset
    draw.line([corner_offset, y2-corner_len, corner_offset, y2], fill=(0, 229, 255, 150), width=lw)
    draw.line([corner_offset, y2, corner_offset+corner_len, y2], fill=(0, 229, 255, 150), width=lw)
    # Bottom-right
    draw.line([x2, y2-corner_len, x2, y2], fill=(0, 229, 255, 150), width=lw)
    draw.line([x2, y2, x2-corner_len, y2], fill=(0, 229, 255, 150), width=lw)
    
    return img

for sz in [192, 512]:
    img = create_icon(sz)
    img.save(f'/Users/rj/jarvis-pwa/frontend/public/icon-{sz}.png', 'PNG')
    print(f'Created icon-{sz}.png')
`;

  execSync(`python3 -c '${script.replace(/'/g, "'\\''")}'`, { stdio: 'inherit' });
  console.log('Icons generated with Python/PIL');
} catch (e) {
  console.log('PIL not available, trying alternative approach...');
  // Try installing Pillow quickly
  try {
    execSync('pip3 install Pillow --quiet 2>/dev/null', { stdio: 'pipe' });
    execSync(`python3 -c '${script.replace(/'/g, "'\\''")}'`, { stdio: 'inherit' });
    console.log('Icons generated after installing Pillow');
  } catch (e2) {
    console.log('Pillow install failed, creating minimal PNG icons...');
    // Create minimal valid PNG files as placeholders
    // These will be replaced by proper icons later
    createMinimalPNG(192, '/Users/rj/jarvis-pwa/frontend/public/icon-192.png');
    createMinimalPNG(512, '/Users/rj/jarvis-pwa/frontend/public/icon-512.png');
  }
}