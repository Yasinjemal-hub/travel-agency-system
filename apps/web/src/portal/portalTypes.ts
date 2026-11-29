export interface PortalProfile {
  id: string;
  fullName: string;
  email: string | null;
  phone: string;
  nationality: string | null;
  registeredAt: string | null;
  emailNotifications: boolean;
  assignedAgent: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
  telegram: {
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    linkedAt: string | null;
  } | null;
}

export interface PortalDashboardStats {
  totalBookings: number;
  activeTrips: number;
  completedTrips: number;
  totalSpent: string;
  pendingBalance: string;
  inquiriesCount: number;
  openSupportCases: number;
  unreadMessages: number;
}

export interface PortalUpcomingTrip {
  id: string;
  reference: string;
  pnr: string | null;
  ticketStatus: string;
  currency: string;
  amountDue: string;
  firstSegment: {
    airline: string;
    flightNo: string;
    origin: string;
    destination: string;
    departAt: string;
    arriveAt: string;
    travelClass: string;
  };
  lastSegment: {
    airline: string;
    flightNo: string;
    origin: string;
    destination: string;
    departAt: string;
    arriveAt: string;
    travelClass: string;
  };
  segmentsCount: number;
  passengersCount: number;
  departAt: string;
  passengers: string[];
}

export interface PortalPendingPayment {
  id: string;
  reference: string;
  currency: string;
  amountDue: string;
  totalPaid: string;
  balance: string;
  dueDate: string | null;
  destination: string;
}

export interface PortalRecentActivity {
  id: string;
  type: 'BOOKING' | 'PAYMENT' | 'SUPPORT' | 'INQUIRY';
  title: string;
  description: string;
  timestamp: string;
  status?: string;
  link: string;
}

export interface PortalDashboardData {
  customer: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string;
  };
  assignedAgent: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
  stats: PortalDashboardStats;
  upcomingTrip: PortalUpcomingTrip | null;
  pendingPayments: PortalPendingPayment[];
  recentActivity: PortalRecentActivity[];
}

export interface PortalSegment {
  sequence: number;
  airline: string;
  flightNo: string;
  origin: string;
  destination: string;
  departAt: string;
  arriveAt: string;
  travelClass: string;
}

export interface PortalBooking {
  id: string;
  reference: string;
  pnr: string | null;
  ticketStatus: string;
  saleDate: string;
  paymentDueDate: string | null;
  amountDue: string;
  currency: string;
  totalPaid: string;
  outstandingBalance: string;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID';
  issuedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  salesAgent: { id: string; name: string; email: string } | null;
  segments: PortalSegment[];
  passengers: Array<{ id: string; name: string; ticketNumber: string | null }>;
}

export interface PortalBookingDetail extends Omit<PortalBooking, 'passengers'> {
  subtotal: string;
  serviceFee: string;
  taxAmount: string;
  discount: string;
  notes: string | null;
  passengers: Array<{
    id: string;
    name: string;
    firstName: string;
    lastName: string;
    fullName: string;
    passengerType: string;
    dateOfBirth: string | null;
    gender: string | null;
    nationality: string | null;
    passportExpiryDate: string | null;
    ticketNumber: string | null;
    passportMasked: string | null;
  }>;
  payments: Array<{
    id: string;
    paymentReference: string;
    amount: string;
    currency: string;
    method: string;
    status: string;
    referenceNo: string | null;
    paidAt: string;
    isRefund: boolean;
  }>;
  supportCases: Array<{
    id: string;
    reference: string;
    subject: string;
    status: string;
    priority: string;
    createdAt: string;
  }>;
}

export interface PortalInquiryOption {
  id: string;
  airline: string;
  flightNumbers: string;
  departAt: string;
  arriveAt: string;
  stops: number;
  travelClass: string;
  totalPrice: string;
  currency: string;
  conditions: string | null;
  selected: boolean;
}

export interface PortalInquiry {
  id: string;
  reference: string;
  tripType: string;
  origin: string;
  destination: string;
  travelDate: string;
  returnDate: string | null;
  adults: number;
  children: number;
  infants: number;
  preferredAirline: string | null;
  travelClass: string;
  status: string;
  budget: string | null;
  budgetCurrency: string;
  notes: string | null;
  assignedAgent: { id: string; name: string; email: string } | null;
  options: PortalInquiryOption[];
  createdAt: string;
}

export interface PortalPassenger {
  id: string;
  fullName: string;
  firstName: string;
  lastName: string;
  passengerType: string;
  dateOfBirth: string | null;
  gender: string | null;
  nationality: string | null;
  passportExpiryDate: string | null;
  passportMasked: string | null;
  lastBookingReference: string | null;
  createdAt: string;
}

export interface PortalPaymentItem {
  id: string;
  paymentReference: string;
  amount: string;
  currency: string;
  method: string;
  status: string;
  channel: string | null;
  referenceNo: string | null;
  paidAt: string;
  isRefund: boolean;
  booking: {
    id: string;
    reference: string;
    pnr: string | null;
    amountDue: string;
    currency: string;
  };
}

export interface PortalPaymentSummary {
  totalPaid: string;
  payments: PortalPaymentItem[];
}

export interface PortalNotification {
  id: string;
  type: string;
  channel: string;
  title: string;
  message: string;
  status: string;
  timestamp: string;
  isRead: boolean;
}

export interface PortalSupportCaseSummary {
  id: string;
  caseNumber: string;
  subject: string;
  status: string;
  priority: string;
  category: string;
  bookingReference: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface PortalSupportCaseDetail extends PortalSupportCaseSummary {
  description: string;
  resolution: string | null;
  messages: Array<{
    id: string;
    body: string;
    createdAt: string;
  }>;
}
