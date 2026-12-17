const colors = { 黑色:'#252b31', 白色:'#ffffff', 黄色:'#ffcb28' }
const materials = ['PLA','PETG','ABS','TPU']
// These samples only label earlier records. They are never selectable.
const previous = {
  薄荷绿:'#54c9ae',雪白:'#ffffff',炭黑:'#333941',银灰:'#aab4be',天空蓝:'#689ff3',
  香芋紫:'#ac8bef',樱花粉:'#fa9fbe',珊瑚橙:'#ff8a57',向日黄:'#ffcd4f',莓果红:'#ef5a5a'
}
const names=Object.keys(colors)
function selection(chosen) {
  const selected=names.filter(name=>chosen.includes(name))
  return {
    selected,color:selected.join('、'),
    swatches:names.map(name=>({name,hex:colors[name],checked:selected.includes(name)}))
  }
}
function toggle(chosen,name) {
  return selection(chosen.includes(name)?chosen.filter(n=>n!==name):chosen.concat(name))
}
function samples(row) {
  return (Array.isArray(row.colors)?row.colors:String(row.color||'').split('、'))
    .map(name=>({name,hex:colors[name]||previous[name]||'#b6bec3'}))
}
const speeds = [
  { value:66, name:'慢速' }, { value:100, name:'标准' },
  { value:124, name:'快速' }, { value:166, name:'极速' }
]
const ticket = id => 'DY-' + id.slice(0,8).toUpperCase()
module.exports = { colors, materials, selection, toggle, samples, speeds, ticket }
