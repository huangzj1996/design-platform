import type {
  ResolvedShaderUniformValue,
  ResolvedShaderUniforms,
} from '@design-ai/editor-core';

/** Largest bitmap side a shader fill is rasterized at. */
const MAX_SHADER_RENDER_SIZE = 1024;

/** Full-screen quad shared with the user-provided fragment shader. */
const SHADER_VERTEX_SOURCE = `
attribute vec2 a_position;
varying vec2 vUv;
void main() {
  vUv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const PRECISION_STATEMENT = /precision\s+(?:lowp|mediump|highp)\s+float\s*;/;

export interface ShaderFillRenderInput {
  /** GLSL source loaded from the fill's URL. */
  readonly source: string;
  readonly uniforms: ResolvedShaderUniforms;
  readonly width: number;
  readonly height: number;
}

/**
 * Rasterizes one shader fill into a PNG data URL the canvas can paint.
 * Returning a promise lets a slower renderer replace the default one.
 */
export type ShaderFillRenderer = (
  input: ShaderFillRenderInput,
) => string | Promise<string>;

function sizeOf(value: number): number {
  return Number.isFinite(value)
    ? Math.min(MAX_SHADER_RENDER_SIZE, Math.max(1, Math.round(value)))
    : 1;
}

/**
 * Accepts either a complete fragment shader or a Shadertoy-style shader that
 * only declares `mainImage`. The latter receives the usual built-in uniforms.
 */
function fragmentSource(source: string): string {
  const text = source.replace(/^\uFEFF/, '');
  if (/void\s+main\s*\(/.test(text)) {
    return PRECISION_STATEMENT.test(text)
      ? text
      : `precision mediump float;\n${text}`;
  }
  if (!/void\s+mainImage\s*\(/.test(text)) {
    throw new Error('着色器缺少 main 或 mainImage 函数');
  }
  // Shadertoy sources expect the built-in uniforms without declaring them.
  return `precision highp float;
uniform vec3 iResolution;
uniform float iTime;
uniform vec4 iMouse;
uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;
varying vec2 vUv;
${text}
void main() {
  vec4 color = vec4(0.0, 0.0, 0.0, 1.0);
  mainImage(color, vUv * iResolution.xy);
  gl_FragColor = color;
}`;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('无法创建着色器');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    const log = gl.getShaderInfoLog(shader)?.trim() ?? '未知编译错误';
    gl.deleteShader(shader);
    throw new Error(`着色器编译失败：${log}`);
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext,
  fragment: string,
): WebGLProgram {
  const vertexShader = compileShader(
    gl,
    gl.VERTEX_SHADER,
    SHADER_VERTEX_SOURCE,
  );
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  if (program === null) {
    throw new Error('无法创建着色器程序');
  }
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    const log = gl.getProgramInfoLog(program)?.trim() ?? '未知链接错误';
    gl.deleteProgram(program);
    throw new Error(`着色器链接失败：${log}`);
  }
  return program;
}

function scalarOf(value: number | boolean | number[]): number {
  if (Array.isArray(value)) {
    return value[0] ?? 0;
  }
  return typeof value === 'boolean' ? Number(value) : value;
}

function vectorOf(value: number | boolean | number[], size: number): number[] {
  const numbers = Array.isArray(value) ? value : [scalarOf(value)];
  return Array.from({ length: size }, (_, index) => numbers[index] ?? 0);
}

/** Applies one declared uniform through the type the shader expects. */
function setUniform(
  gl: WebGLRenderingContext,
  location: WebGLUniformLocation,
  type: number,
  value: number | boolean | number[],
): void {
  switch (type) {
    case gl.FLOAT:
      gl.uniform1f(location, scalarOf(value));
      return;
    case gl.FLOAT_VEC2:
      gl.uniform2f(location, ...(vectorOf(value, 2) as [number, number]));
      return;
    case gl.FLOAT_VEC3:
      gl.uniform3f(
        location,
        ...(vectorOf(value, 3) as [number, number, number]),
      );
      return;
    case gl.FLOAT_VEC4:
      gl.uniform4f(
        location,
        ...(vectorOf(value, 4) as [number, number, number, number]),
      );
      return;
    case gl.INT:
    case gl.BOOL:
      gl.uniform1i(location, Math.trunc(scalarOf(value)));
      return;
    default:
      // Samplers, matrices and other kinds have no editable fill value.
      return;
  }
}

/** Value of a host-provided uniform a Shadertoy-style shader may declare. */
function builtInUniformValue(
  name: string,
  width: number,
  height: number,
): ResolvedShaderUniformValue | undefined {
  switch (name) {
    case 'uResolution':
      return [width, height];
    case 'iResolution':
      return [width, height, 1];
    case 'uTime':
    case 'iTime':
      return 0;
    case 'uMouse':
      return [0, 0];
    case 'iMouse':
      return [0, 0, 0, 0];
    default:
      return undefined;
  }
}

function applyUniforms(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  uniforms: ResolvedShaderUniforms,
  width: number,
  height: number,
): void {
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let index = 0; index < count; index += 1) {
    const info = gl.getActiveUniform(program, index);
    if (info === null) {
      continue;
    }
    const name = info.name.replace(/\[0\]$/, '');
    // Built-in values win over a user parameter with the same name.
    const declared = builtInUniformValue(name, width, height) ?? uniforms[name];
    if (declared === undefined) {
      continue;
    }
    const location = gl.getUniformLocation(program, info.name);
    if (location !== null) {
      setUniform(gl, location, info.type, declared);
    }
  }
}

/**
 * Renders one shader to a bitmap with WebGL. The canvas paints the result as
 * an image, so every parameter edit produces an immediately visible fill.
 */
export function renderShaderFill(input: ShaderFillRenderInput): string {
  const width = sizeOf(input.width);
  const height = sizeOf(input.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
  });
  if (gl === null) {
    throw new Error('当前环境不支持 WebGL');
  }

  const program = createProgram(gl, fragmentSource(input.source));
  try {
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    applyUniforms(gl, program, input.uniforms, width, height);

    const buffer = gl.createBuffer();
    if (buffer === null) {
      throw new Error('无法创建着色器几何缓冲');
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const position = gl.getAttribLocation(program, 'a_position');
    if (position >= 0) {
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    // WebGL stores pixels bottom to top; the image paint expects the reverse.
    const output = document.createElement('canvas');
    output.width = width;
    output.height = height;
    const context = output.getContext('2d');
    if (context === null) {
      throw new Error('无法创建着色器输出画布');
    }
    const image = context.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      image.data.set(
        pixels.subarray((height - 1 - y) * width * 4, (height - y) * width * 4),
        y * width * 4,
      );
    }
    context.putImageData(image, 0, 0);
    return output.toDataURL('image/png');
  } finally {
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
