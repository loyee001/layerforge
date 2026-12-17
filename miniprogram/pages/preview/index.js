const { colors, selection, toggle } = require('../../lib/catalog')
const { software, axesAt, fit, tint, yaw0, pitch0 } = require('../../lib/renderer')
const app = getApp()

function distance(points) {
  return Math.hypot(points[0].clientX - points[1].clientX, points[0].clientY - points[1].clientY)
}

Page({
  data:{ ...selection([]), unavailable:false },
  onLoad(query) {
    const color = decodeURIComponent(query.color || '')
    this.setData(selection(color.split('、')))
  },
  onReady() {
    this.createSelectorQuery().select('#sample').fields({node:true, size:true}).exec(rows => {
      if (this.disposed) return
      try {
        const view = rows[0]
        const canvas = view.node
        const ratio = Math.min(2, 680 / Math.max(view.width, view.height))
        this.width = canvas.width = Math.round(view.width * ratio)
        this.height = canvas.height = Math.round(view.height * ratio)
        const points = new Float32Array(require('../../lib/mesh'))
        for (let i = 0; i < points.length; i++) {
          points[i] = (points[i] - (i % 3 === 2 ? 3250 : 0)) / 6500
        }
        const box = fit(points)
        this.center = box.center
        this.scale = Math.min(this.width * .8 / box.width, this.height * .81 / box.height)
        this.canvas = canvas
        this.renderer = software(canvas.getContext('2d'), points)
        this.reset()
      } catch (error) { this.setData({unavailable:true}) }
    })
  },
  reset() {
    this.yaw = yaw0
    this.pitch = pitch0
    this.zoom = 1
    this.draw()
  },
  draw() {
    if (!this.renderer || this.frame || this.data.unavailable) return
    this.frame = this.canvas.requestAnimationFrame(() => {
      this.frame = 0
      if (this.disposed) return
      try {
        this.renderer.draw({
          width:this.width, height:this.height, axes:axesAt(this.yaw,this.pitch),
          zoom:this.zoom * this.scale, center:this.center, color:(this.data.selected.length?this.data.selected:['白色']).reduce((all,name)=>all.concat(tint(colors[name])),[])
        })
      } catch (error) { this.setData({unavailable:true}) }
    })
  },
  begin(e) { this.previous = e.touches },
  move(e) {
    const old = this.previous
    const next = this.previous = e.touches
    if (!this.renderer || !old || old.length !== next.length || !next.length) return
    if (next.length > 1) {
      const z = this.zoom * distance(next) / Math.max(1, distance(old))
      this.zoom = Math.min(3, Math.max(0.5,z))
    } else {
      this.yaw -= (next[0].clientX - old[0].clientX) * .014
      this.pitch = Math.min(1.5, Math.max(-1.5, this.pitch + (next[0].clientY - old[0].clientY) * .014))
    }
    this.draw()
  },
  choose(e) {
    this.setData(toggle(this.data.selected,e.currentTarget.dataset.name))
    this.draw()
  },
  apply() {
    if (!this.data.selected.length) return
    if (app.globalData.agreed) app.globalData.previewColor = this.data.color
    wx.navigateBack()
  },
  onUnload() {
    this.disposed = true
    if (this.frame) this.canvas.cancelAnimationFrame(this.frame)
    this.renderer = this.canvas = null
  }
})
