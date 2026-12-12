export const APP_NAME = 'EventPilot' as const;
export const APP_TIME_ZONE = 'Asia/Manila' as const;
export const APP_CURRENCY = 'PHP' as const;

export type OrganizationRole = 'owner' | 'admin' | 'event_manager' | 'judge' | 'member';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
export type PlanCode = 'free' | 'standard' | 'premium';
