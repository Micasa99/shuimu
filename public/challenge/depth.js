// WebGL2 小工具，和一张会动的图版：先是墨线，再上颜色，指针移动时按深度错开。
// const p = plate(canvas); await p.load({ink, color, depth}); p.draw({reveal: 0..1, x: -1..1, y: -1..1})
// 浏览器没有 WebGL2 时 plate() 和 surface() 返回 null，调用方留着普通图片就行。
const VERT = `#version 300 es
in vec2 p; out vec2 v;
void main(){ v = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p, 0., 1.); }`   // v 从左上角数起，和图片的行序一致

export const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o;
const vec3 INK = vec3(.122,.114,.102), PAPER = vec3(.957,.945,.918);
float hash(float n){ return fract(sin(n*91.7)*43758.55); }
// 一条线盖住这个像素的比例：d 到线中心的距离，h 半宽，w 一个像素的宽度，单位相同
float line(float d, float h, float w){ return clamp((min(d+.5*w,h)-max(d-.5*w,-h))/w, 0., 1.); }
`

export function surface(canvas) {
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: false, powerPreference: 'high-performance'})
  if (!gl) return null
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const blank = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, blank)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  const compile = (type, text) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, text)
    gl.compileShader(s)
    return s
  }
  return {
    gl,
    // 返回一个函数：给它 uniform 的值，它画满整张画布
    program(frag) {
      const q = gl.createProgram(), f = compile(gl.FRAGMENT_SHADER, frag)
      gl.attachShader(q, compile(gl.VERTEX_SHADER, VERT))
      gl.attachShader(q, f)
      gl.bindAttribLocation(q, 0, 'p')
      gl.linkProgram(q)
      if (!gl.getProgramParameter(q, gl.LINK_STATUS)) throw Error(gl.getShaderInfoLog(f) || gl.getProgramInfoLog(q) || 'shader')
      const at = {}
      for (let i = gl.getProgramParameter(q, gl.ACTIVE_UNIFORMS); i--;) {
        const u = gl.getActiveUniform(q, i)
        at[u.name] = {loc: gl.getUniformLocation(q, u.name), image: u.type === gl.SAMPLER_2D}
      }
      return values => {
        gl.useProgram(q)
        let unit = 0
        for (const [name, {loc, image}] of Object.entries(at)) {
          const x = values[name]
          if (image) {
            gl.activeTexture(gl.TEXTURE0 + unit)
            gl.bindTexture(gl.TEXTURE_2D, x || blank)
            gl.uniform1i(loc, unit++)
          } else if (Array.isArray(x)) gl['uniform' + x.length + 'f'](loc, ...x)
          else if (x !== undefined) gl.uniform1f(loc, x)
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    },
    async texture(url, wrap) {
      const source = new Image()
      source.src = url
      await source.decode()
      const image = await createImageBitmap(source), t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      image.close()
      return t
    },
    size(width, height) {
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, {width, height})
      gl.viewport(0, 0, width, height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
  }
}

const PLATE = HEAD + `
uniform sampler2D ink, color, depth; uniform vec2 look; uniform float reveal;
void main(){
  vec2 q = .5+(v-.5)*.94, p = q;                                   // 四周留一点边，错开时不露底
  for(int i=0;i<5;i++) p = q-look*.03*(texture(depth,p).r-.45);
  float y = v.y*92., on = reveal*1.95-(1.-texture(depth,p).r)*.4-v.x*.35-.12;   // 近处先上色，从左往右
  o = vec4(mix(texture(ink,p).rgb, texture(color,p).rgb, line(abs(fract(y)-.5), on*.62, fwidth(y))), 1.);
}`

export function plate(canvas) {
  const s = surface(canvas)
  if (!s) return null
  const paint = s.program(PLATE)
  let set, turn = 0
  const free = x => { for (const t of Object.values(x || {})) s.gl.deleteTexture(t) }
  return {
    // 连着换图时只有最后一次算数；被后来的顶掉时返回 false
    async load(urls) {
      const mine = ++turn, next = Object.fromEntries(await Promise.all(Object.entries(urls).map(async ([k, url]) => [k, await s.texture(url)])))
      if (mine !== turn) { free(next); return false }
      free(set)
      set = next
      return true
    },
    draw({reveal = 1, x = 0, y = 0} = {}) {
      if (!set) return
      const n = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2)) || 640
      s.size(n, n)
      paint({...set, reveal, look: [x, y]})
    }
  }
}
