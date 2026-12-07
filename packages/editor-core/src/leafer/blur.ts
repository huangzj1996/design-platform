import { Creator, Effect, Matrix, Paint, type UI } from '@leafer-ui/draw';

type RenderCanvas = Parameters<UI['__render']>[0];
type RenderOptions = Parameters<UI['__render']>[1];
type RenderWorld = ReturnType<UI['__getNowWorld']>;
type ShadowIndex = { kind: 'shadow' | 'innerShadow'; index: number };

export interface LayerBlurPass {
  radius: number;
  shadows: ShadowIndex[];
}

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

function scaledRadius(
  radius: number,
  world: RenderWorld,
  canvas: RenderCanvas,
): number {
  const scale = Math.hypot(world.a, world.b);
  // Keep very large declared radii finite at render time.
  return scale === 0
    ? 0
    : Math.min(radius * scale, Math.max(canvas.width, canvas.height));
}

function shadowPrefix<T>(
  shadows: T[] | undefined,
  deferred: number,
): T[] | undefined {
  if (!shadows || deferred === 0) return shadows;
  return shadows.length > deferred ? shadows.slice(0, -deferred) : undefined;
}

function renderBeforeBlur(
  node: UI,
  render: UI['__render'],
  layers: readonly LayerBlurPass[],
): UI['__render'] {
  let outer = 0;
  let inner = 0;
  for (const layer of layers) {
    for (const { kind } of layer.shadows) {
      if (kind === 'shadow') outer++;
      else inner++;
    }
  }
  if (outer === 0 && inner === 0) return render;

  return (canvas, options) => {
    const data = node.__;
    const { shadow, innerShadow, __isFastShadow } = data;
    data.shadow = shadowPrefix(shadow, outer);
    data.innerShadow = shadowPrefix(innerShadow, inner);
    data.__isFastShadow = false;
    try {
      render(canvas, options);
    } finally {
      data.shadow = shadow;
      data.innerShadow = innerShadow;
      data.__isFastShadow = __isFastShadow;
    }
  };
}

function drawShadowsAfterBlur(
  node: UI,
  canvas: RenderCanvas,
  options: RenderOptions,
  shadows: readonly ShadowIndex[],
): void {
  node.__nowWorld = node.__getNowWorld(options);
  const shape = Paint.shape(node, canvas, options);
  canvas.save();
  try {
    canvas.setWorld((node.__nowWorld = node.__getNowWorld(options)));
    canvas.opacity = options.ignoreOpacity
      ? 1
      : (node.opacity ?? 1) * (options.dimOpacity || 1);
    for (const { kind, index } of shadows) {
      const nativeShadows = node.__[kind];
      const shadow = nativeShadows?.[index];
      if (shadow === undefined) continue;
      // An outer shadow above the blur still belongs outside the element silhouette.
      node.__[kind] = [kind === 'shadow' ? { ...shadow, box: true } : shadow];
      try {
        Effect[kind](node, canvas, shape);
      } finally {
        node.__[kind] = nativeShadows;
      }
    }
  } finally {
    canvas.restore();
    shape.worldCanvas?.recycle();
    shape.canvas.recycle();
  }
}

/** Renders background blur behind the element and stacks layer blur with its shadows. */
export function applyBlur(
  node: UI,
  layers: readonly LayerBlurPass[],
  background: number,
): void {
  if (layers.length === 0 && background === 0) return;

  const spread = layers.reduce((total, { radius }) => total + radius * 3, 0);
  if (spread > 0) node.renderSpread = Math.min(spread, Number.MAX_SAFE_INTEGER);

  const render = node.__render.bind(node);
  let content = renderBeforeBlur(node, render, layers);
  for (const layer of layers) {
    const previous = content;
    content = (canvas, options) => {
      const world = node.__getNowWorld(options);
      const radius = scaledRadius(layer.radius, world, canvas);
      if (radius > 0) blurLayer(previous, canvas, options, world, radius);
      else previous(canvas, options);
      if (layer.shadows.length > 0)
        drawShadowsAfterBlur(node, canvas, options, layer.shadows);
    };
  }

  node.__render = (canvas, options) => {
    if (options.shape || !node.__worldOpacity) {
      render(canvas, options);
      return;
    }
    if (background > 0) {
      const world = node.__getNowWorld(options);
      const radius = scaledRadius(background, world, canvas);
      if (radius > 0)
        blurBackdrop(node, canvas, world, radius, node.opacity ?? 1);
    }
    content(canvas, options);
  };
}
