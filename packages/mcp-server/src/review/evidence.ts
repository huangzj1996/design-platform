import type { LayoutBox } from '@design-ai/design-schema';

function contains(box: LayoutBox, x: number, y: number) {
  return (
    box.x <= x + 1e-6 &&
    box.y <= y + 1e-6 &&
    box.x + box.width >= x - 1e-6 &&
    box.y + box.height >= y - 1e-6
  );
}

function covers(boxes: LayoutBox[], target: LayoutBox) {
  const { x, y, width, height } = target;
  const candidates = boxes.filter(
    (b) =>
      b.x <= x + width &&
      b.x + b.width >= x &&
      b.y <= y + height &&
      b.y + b.height >= y,
  );
  if (
    candidates.some(
      (b) => contains(b, x, y) && contains(b, x + width, y + height),
    )
  )
    return true;
  const cuts = [
    x,
    x + width,
    ...candidates
      .flatMap((b) => [b.x, b.x + b.width])
      .filter((v) => v > x && v < x + width),
  ].sort((a, b) => a - b);
  return cuts.slice(1).every((right, i) => {
    let bottom = y;
    for (const b of candidates
      .filter((b) => b.x <= cuts[i] + 1e-6 && b.x + b.width >= right - 1e-6)
      .sort((a, b) => a.y - b.y)) {
      if (b.y > bottom + 1e-6) break;
      bottom = Math.max(bottom, b.y + b.height);
      if (bottom >= y + height - 1e-6) return true;
    }
    return false;
  });
}

export class ReviewEvidence {
  private readonly layout = new Set<string>();

  private readonly pages = new Map<string, Map<string, string | null>>();
  private readonly images: LayoutBox[] = [];
  private readonly warnings: LayoutBox[] = [];
  private readonly thumbnails: LayoutBox[] = [];

  constructor(readonly version: string) {}

  recordScreenshot(
    version: string,
    {
      bounds,
      width,
      height,
    }: { bounds: LayoutBox; width: number; height: number },
    incomplete: boolean,
  ) {
    if (version !== this.version) return;
    if (incomplete) this.warnings.push(bounds);
    else if (
      (width < 2 && bounds.width >= 2) ||
      (height < 2 && bounds.height >= 2)
    )
      this.thumbnails.push(bounds);
    else this.images.push(bounds);
  }

  recordPage(
    version: string,
    coveredIds: string[],
    key: string,
    cursor: string | undefined,
    next: unknown,
  ) {
    if (version !== this.version || (next !== null && typeof next !== 'string'))
      return;
    const pages = this.pages.get(key) ?? new Map<string, string | null>();
    this.pages.set(key, pages);
    pages.set(cursor ?? '', next);
    let current = pages.get('');
    while (current) current = pages.get(current);
    if (current === null) {
      for (const id of coveredIds) this.layout.add(id);
      this.pages.delete(key);
    }
  }

  missing(id: string, bounds: LayoutBox) {
    if (!this.layout.has(id)) return '布局检测缺失或分页未读完';
    if (covers(this.images, bounds)) return;
    if (covers(this.warnings, bounds)) return '截图资源不完整';
    if (covers(this.thumbnails, bounds)) return '截图分辨率不足';
    return '缺少覆盖该区域的场景截图';
  }
}
