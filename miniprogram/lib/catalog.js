const colors = {
  "薄荷绿": "#54c9ae",
  "雪白": "#ffffff",
  "炭黑": "#333941",
  "银灰": "#aab4be",
  "天空蓝": "#689ff3",
  "香芋紫": "#ac8bef",
  "樱花粉": "#fa9fbe",
  "珊瑚橙": "#ff8a57",
  "向日黄": "#ffcd4f",
  "莓果红": "#ef5a5a"
}
const swatches = Object.keys(colors).map(name => ({ name, hex:colors[name] }))
const speeds = [
  { value:66, name:'慢速' }, { value:100, name:'标准' },
  { value:124, name:'快速' }, { value:166, name:'极速' }
]
const ticket = id => 'DY-' + id.slice(0,8).toUpperCase()
module.exports = { colors, swatches, speeds, ticket }
