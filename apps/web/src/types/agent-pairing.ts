export type AgentPairingStatus =
  | 'awaiting_agent'
  | 'review'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export interface AgentPairingDevice {
  id: string;
  name: string;
  platform: string;
  hostname?: string;
  agentVersion?: string;
  extensionInstalled?: boolean;
  discoveredAt: string;
}

export interface AgentPairingSession {
  id: string;
  status: AgentPairingStatus;
  expiresAt: string;
  createdAt: string;
  device?: AgentPairingDevice;
  message?: string;
}

export interface StartAgentPairingRequest {
  deviceName?: string;
}

export interface StartAgentPairingResponse {
  session: AgentPairingSession;
  challenge: string;
}

export interface GetAgentPairingSessionResponse {
  session: AgentPairingSession;
}

export interface ApproveAgentPairingRequest {
  deviceId: string;
}

export interface ApproveAgentPairingResponse {
  session: AgentPairingSession;
  approved: boolean;
}

export interface CancelAgentPairingResponse {
  cancelled: boolean;
}

export interface AgentPairingError {
  code:
    | 'PAIRING_SESSION_NOT_FOUND'
    | 'PAIRING_SESSION_EXPIRED'
    | 'DEVICE_NOT_FOUND'
    | 'DEVICE_ALREADY_REGISTERED'
    | 'PAIRING_NOT_READY'
    | 'PAIRING_ALREADY_COMPLETED'
    | 'PAIRING_REJECTED'
    | 'PAIRING_CANCELLED'
    | 'PAIRING_RATE_LIMITED';
  message: string;
}
