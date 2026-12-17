export const colors = { 黑色:"#252b31", 白色:"#ffffff", 黄色:"#ffcb28" } as const;
export type Color = keyof typeof colors;
export const swatches = Object.keys(colors) as Color[];
export const materials = ["PLA","PETG","ABS","TPU"] as const;

// Only for reading earlier submissions. Never generate options from this map.
const previous:Record<string,string> = {
  薄荷绿:"#54c9ae", 雪白:"#ffffff", 炭黑:"#333941", 银灰:"#aab4be",
  天空蓝:"#689ff3", 香芋紫:"#ac8bef", 樱花粉:"#fa9fbe", 珊瑚橙:"#ff8a57",
  向日黄:"#ffcd4f", 莓果红:"#ef5a5a",
};
export function displayHex(name:string) {
  if(Object.hasOwn(colors,name)) return colors[name as Color];
  return Object.hasOwn(previous,name)?previous[name]:"#b6bec3";
}
export function chosenColors(value:unknown) {
  if(!Array.isArray(value)||!value.length||value.length>swatches.length ||
      value.some(c=>typeof c!=="string"||!Object.hasOwn(colors,c))||new Set(value).size!==value.length) return null;
  // Order is a display convention and is never a second charge on a retry.
  return swatches.filter(c=>value.includes(c));
}
export function withColors<T extends {color:string}>(record:T) {
  return {...record,colors:record.color.split("、")};
}
export const speeds = [66, 100, 124, 166] as const;
export type PrintRequest = {
  id: string;
  name: string;
  material: string|null;
  color: string;
  colors: string[];
  speed: number;
  createdAt: string;
  growthCost: number;
};
