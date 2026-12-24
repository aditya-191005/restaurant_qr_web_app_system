export type FloorId = string;

export type TableShape = "round" | "square" | "rectangular";

export type TableStatus =
  "available" | "occupied" | "reserved" | "preparing" | "cleaning";

export type OrderType = "dine-in" | "takeaway";

export type OrderPrepStatus = "preparing" | "ready" | "served";

export interface TableActivityEntry {
  id: string;
  timestamp: number;
  action: string;
  detail: string;
  actor: string;
}

export interface Floor {
  id: FloorId;
  name: string;
  shortLabel: string;
  description: string;
  width: number;
  height: number;
}

export interface RestaurantTable {
  id: string;
  number: string;
  qrCodeId?: string;
  floorId: FloorId;
  shape: TableShape;
  x: number;
  y: number;
  width: number;
  height: number;
  capacity: number;
  status: TableStatus;
  seatedAt?: number;
  guestName?: string;
  partySize?: number;
  reservationId?: string;
  activeSessionId?: string;
  activeOrderId?: string;
  combinedGroupId?: string;
  isActive?: boolean;
  waiterCallRequested?: boolean;
  waiterCallAt?: number;
  waiterStatus?: "requested" | "dispatched";
  waiterDispatchedAt?: number;
  history: TableActivityEntry[];
}

export interface CombinedTableGroup {
  id: string;
  label: string;
  floorId: FloorId;
  tableIds: string[];
  totalCapacity: number;
  status: TableStatus;
  createdAt: number;
  isTemporary?: boolean;
  expiresAt?: number;
  seatedAt?: number;
  guestName?: string;
  partySize?: number;
  reservationId?: string;
  activeSessionId?: string;
  activeOrderId?: string;
  waiterCallRequested?: boolean;
  waiterCallAt?: number;
  waiterStatus?: "requested" | "dispatched";
  waiterDispatchedAt?: number;
  note?: string;
}

export interface OrderItem {
  id: string;
  name: string;
  qty: number;
  price: number;
  specialInstructions?: string;
  allergyWarning?: string;
}

export type KitchenTicketStatus = "queued" | "preparing" | "ready";

export interface ReceptionOrder {
  id: string;
  orderNumber: string;
  sessionId?: string;
  type: OrderType;
  floorId?: FloorId;
  tableId?: string;
  combinedGroupId?: string;
  tableLabel: string;
  customerName: string;
  items: OrderItem[];
  status: OrderPrepStatus;
  kitchenStatus?: KitchenTicketStatus;
  createdAt: number;
  prepStartedAt?: number;
  readyAt?: number;
  specialInstructions?: string;
  allergyWarning?: string;
  subtotalAmount?: number;
  taxRate?: number;
  discountAmount?: number;
  totalAmount: number;
  paid?: boolean;
  paidAmount?: number;
  remainingAmount?: number;
  billId?: string;
  billStatus?: "unpaid" | "partially_paid" | "paid";
  paymentMethod?: "card" | "cash" | "upi";
  pendingPayment?: {
    billId: string;
    paymentId: string;
    amountPaise: number;
    paymentUrl?: string;
    upiUri?: string;
    expiresAt?: number;
  };
}

export interface Reservation {
  id: string;
  floorId: FloorId;
  tableId?: string;
  combinedGroupId?: string;
  guestName: string;
  partySize: number;
  timeLabel: string;
  phone: string;
  status: "confirmed" | "seated" | "cancelled";
  notes?: string;
}

export interface WaitlistEntry {
  id: string;
  guestName: string;
  partySize: number;
  preferredFloorId?: FloorId;
  quotedMinutes: number;
  arrivedAt: number;
  notes?: string;
}

export interface ReceptionNotification {
  id: string;
  type: "info" | "warning" | "urgent" | "success";
  title: string;
  message: string;
  createdAt: number;
  read: boolean;
  targetTableId?: string;
}

export interface MenuCategory {
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  imageUrl?: string;
  isAvailable: boolean;
  createdAt: number;
  updatedAt: number;
}

export type StaffRole = "admin" | "reception" | "kitchen";

export interface StaffMember {
  id: string;
  staffId: string;
  name: string;
  email: string;
  role: StaffRole;
  status: "active" | "inactive";
  passwordHash: string;
  passwordSalt: string;
  createdAt: number;
  updatedAt: number;
}

export type PublicStaffMember = Omit<
  StaffMember,
  "passwordHash" | "passwordSalt"
>;

export interface ReceptionState {
  operatingStatus: "open" | "busy";
  restaurantName: string;
  floors: Floor[];
  tables: RestaurantTable[];
  combinedGroups: CombinedTableGroup[];
  orders: ReceptionOrder[];
  reservations: Reservation[];
  waitlist: WaitlistEntry[];
  notifications: ReceptionNotification[];
  menuCategories: MenuCategory[];
  menuItems: MenuItem[];
  staffMembers: StaffMember[];
  updatedAt: number;
}
