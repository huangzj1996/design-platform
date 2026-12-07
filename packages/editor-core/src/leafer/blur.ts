import { Creator, Matrix, type UI } from '@leafer-ui/draw';

type RenderCanvas = Parameters<UI['__render']>[0];
type RenderOptions = Parameters<UI['__render']>[1];
type RenderWorld = ReturnType<UI['__getNowWorld']>;

function blurBackdrop(
  node: UI,
  canvas: RenderCanvas,
  world: RenderWorld,
  radius: number,
  opacity: number,
): void {
  const backdrop = canvas.getSameCanvas();
  canvas.save();
  try {
    backdrop.resetTransform();
    backdrop.setWorldBlur(radius);
    backdrop.copyWorld(canvas);

    canvas.setWorld(world);
    if (node.tag === 'Text') {
      canvas.beginPath?.();
      node.__drawPathByBox(canvas);
    } else {
      node.__drawRenderPath(canvas);
    }
    canvas.clipUI(node);
    canvas.resetTransform();

    // Interpolate the backdrop within the clip, including transparent pixels.
    canvas.opacity = opacity;
    canvas.blendMode = 'destination-out';
    canvas.fillStyle = '#000';
    canvas.fillRect(0, 0, canvas.pixelWidth, canvas.pixelHeight);
    canvas.copyWorld(backdrop, undefined, undefined, 'lighter');
  } finally {
    canvas.restore();
    backdrop.recycle();
  }
}

function blurLayer(
  render: UI['__render'],
  canvas: RenderCanvas,
  options: RenderOptions,
  world: RenderWorld,
  radius: number,
): void {
  const { width, height, pixelRatio } = canvas;
  const createCanvas = Creator.canvas;
  const padding = createCanvas
    ? Math.ceil(Math.min(radius * 3, width, height))
    : 0;
  const left = world.x < 0 ? padding : 0;
  const top = world.y < 0 ? padding : 0;
  const right = world.x + world.width > width ? padding : 0;
  const bottom = world.y + world.height > height ? padding : 0;
  const needsPadding =
    createCanvas !== undefined && left + top + right + bottom > 0;
  const surface = needsPadding
    ? createCanvas({
        width: width + left + right,
        height: height + top + bottom,
        pixelRatio,
      })
    : canvas.getSameCanvas(false, true);
  if (needsPadding) {
    surface.save();
    surface.smooth = canvas.smooth;
    surface.pixelSnap = canvas.pixelSnap;
  }

  canvas.save();
  try {
    // Capture overflow so paint outside the viewport can still contribute to the blur.
    const matrix = needsPadding ? new Matrix(options.matrix) : undefined;
    if (matrix) {
      matrix.e += left;
      matrix.f += top;
    }
    render(surface, {
      ...options,
      bounds: undefined,
      includes: true,
      matrix: matrix?.withScale() ?? options.matrix,
    });
    canvas.resetTransform();
    canvas.opacity = 1;
    canvas.blendMode = 'source-over';
    canvas.setWorldBlur(radius);
    canvas.drawImage(
      surface.view as CanvasImageSource,
      -left * pixelRatio,
      -top * pixelRatio,
    );
  } finally {
    canvas.restore();
    surface.recycle();
  }
}

/** Supplies the blur passes missing from Leafer 2.3's element renderer. */
export function applyBlur(node: UI, layer: number, background: number): void {
  if (layer === 0 && background === 0) return;

  if (layer > 0)
    node.renderSpread = Math.min(layer * 3, Number.MAX_SAFE_INTEGER);
  const render = node.__render.bind(node);
  node.__render = (canvas: RenderCanvas, options: RenderOptions) => {
    if (options.shape || !node.__worldOpacity) {
      render(canvas, options);
      return;
    }

    const world = node.__getNowWorld(options);
    const scale = Math.hypot(world.a, world.b);
    // Radius values larger than the available surface still need a finite filter.
    const maxRadius = Math.max(canvas.width, canvas.height);
    if (background > 0 && scale > 0) {
      blurBackdrop(
        node,
        canvas,
        world,
        Math.min(background * scale, maxRadius),
        node.opacity ?? 1,
      );
    }
    if (layer === 0 || scale === 0) {
      render(canvas, options);
      return;
    }

    // The layer's paint and descendants share one isolated surface.
    blurLayer(
      render,
      canvas,
      options,
      world,
      Math.min(layer * scale, maxRadius),
    );
  };
}
