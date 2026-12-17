import type { PrintRequest } from "./catalog";

export const statusText = {
  pending: "待审核",
  appealed: "申诉待复审",
  approved: "已通过",
  rejected: "未通过",
} as const;

export type ReviewStatus = keyof typeof statusText;
export type Decision = Exclude<ReviewStatus, "pending">;
export type QueueFilter = ReviewStatus | "all";
export type ReviewEvent = {
  status: Decision;
  revision: number;
  note: string;
  createdAt: string;
};
export type ReviewedRequest = PrintRequest & {
  applicantName?: string | null;
  source: "web" | "wechat" | "dev" | "mini";
  amountFen: number;
  refundedFen: number;
  payStatus: "none" | "unpaid" | "paid" | "closed" | "refunded" | "partial_refund";
  payMode: "demo" | "wechat" | "off";
  status: ReviewStatus;
  revision: number;
  events: ReviewEvent[];
};
export type RequestList = {
  rows: ReviewedRequest[];
  counts: Record<QueueFilter, number>;
};
export const pageSize = 20;
export const maxNoteLength = 500;
