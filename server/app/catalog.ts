export const colors = {
  薄荷绿: "#54c9ae",
  雪白: "#ffffff",
  炭黑: "#333941",
  银灰: "#aab4be",
  天空蓝: "#689ff3",
  香芋紫: "#ac8bef",
  樱花粉: "#fa9fbe",
  珊瑚橙: "#ff8a57",
  向日黄: "#ffcd4f",
  莓果红: "#ef5a5a",
} as const;

export const speeds = [66, 100, 124, 166] as const;

export type PrintRequest = {
  id: string;
  name: string;
  color: string;
  speed: number;
  createdAt: string;
  growthCost: number;
};
