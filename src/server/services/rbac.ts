import type {
  DonorRecord,
  FinancialTransactionRecord,
  ItemDonationRecord,
  ProjectMembershipRecord,
  ProjectRecord,
  UserRecord,
} from '../../shared/types.ts';

export interface AuthContextUser {
  id: string;
  role: UserRecord['role'];
  status: UserRecord['status'];
  email: string;
  name: string;
  assignedProjectIds: string[];
}

export function isSuperAdmin(user: Pick<AuthContextUser, 'role'>): boolean {
  return user.role === 'SUPER_ADMIN';
}

export function isAdminOrAbove(user: Pick<AuthContextUser, 'role'>): boolean {
  return user.role === 'SUPER_ADMIN' || user.role === 'ADMIN';
}

export function canAccessProject(user: AuthContextUser, projectId: string): boolean {
  if (user.status !== 'ACTIVE') return false;
  if (user.role === 'SUPER_ADMIN') return true;
  return user.assignedProjectIds.includes(projectId);
}

export function canManageProjects(user: AuthContextUser): boolean {
  return user.status === 'ACTIVE' && user.role === 'SUPER_ADMIN';
}

export function canManageUsers(user: AuthContextUser): boolean {
  return user.status === 'ACTIVE' && user.role === 'SUPER_ADMIN';
}

export function canManageAccountsAndBudgets(user: AuthContextUser): boolean {
  return user.status === 'ACTIVE' && user.role === 'SUPER_ADMIN';
}

export function canViewProjectFinances(user: AuthContextUser, projectId: string): boolean {
  if (user.status !== 'ACTIVE') return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'ADMIN') return user.assignedProjectIds.includes(projectId);
  // Regular USER must NEVER view project-wide balances, accounts, or reports
  return false;
}

export function canInitiateTransfer(user: AuthContextUser, projectId: string): boolean {
  if (user.status !== 'ACTIVE') return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'ADMIN') return user.assignedProjectIds.includes(projectId);
  return false;
}

export function canViewTransaction(
  user: AuthContextUser,
  tx: Pick<FinancialTransactionRecord, 'projectId' | 'createdBy'>,
): boolean {
  if (!canAccessProject(user, tx.projectId)) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') return true;
  return tx.createdBy === user.id;
}

export function canEditOrVoidTransaction(
  user: AuthContextUser,
  tx: Pick<FinancialTransactionRecord, 'projectId' | 'createdBy' | 'status'>,
  project: Pick<ProjectRecord, 'status'>,
): { allowed: boolean; reason?: string } {
  if (user.status !== 'ACTIVE') {
    return { allowed: false, reason: 'Account is inactive.' };
  }
  if (!canAccessProject(user, tx.projectId)) {
    return { allowed: false, reason: 'You are not assigned to this project.' };
  }
  if (project.status !== 'ACTIVE') {
    return {
      allowed: false,
      reason: `Project is ${project.status.toLowerCase()}. Financial modifications are disabled.`,
    };
  }
  if (tx.status === 'VOIDED') {
    return { allowed: false, reason: 'Voided transactions cannot be modified.' };
  }
  if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') {
    return { allowed: true };
  }
  if (tx.createdBy !== user.id) {
    return { allowed: false, reason: 'Users may only modify transactions they personally created.' };
  }
  return { allowed: true };
}

export function canViewItemDonation(
  user: AuthContextUser,
  item: Pick<ItemDonationRecord, 'projectId' | 'createdBy'>,
): boolean {
  if (!canAccessProject(user, item.projectId)) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') return true;
  return item.createdBy === user.id;
}

export function canViewDonor(
  user: AuthContextUser,
  donor: Pick<DonorRecord, 'projectId' | 'createdBy'>,
): boolean {
  if (!canAccessProject(user, donor.projectId)) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') return true;
  // Normal Users may only view donors they personally entered, never other users' private donor records
  return donor.createdBy === user.id;
}

export function canManageDonor(
  user: AuthContextUser,
  donor: Pick<DonorRecord, 'projectId' | 'createdBy'>,
): boolean {
  if (!canAccessProject(user, donor.projectId)) return false;
  if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') return true;
  return donor.createdBy === user.id;
}

export function canViewAuditLogs(user: AuthContextUser, projectId?: string | null): boolean {
  if (user.status !== 'ACTIVE') return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.role === 'ADMIN') {
    if (!projectId) return true; // Filtered down to assigned projects
    return user.assignedProjectIds.includes(projectId);
  }
  return false;
}

export function canGenerateOrganizationReports(user: AuthContextUser): boolean {
  return user.status === 'ACTIVE' && user.role === 'SUPER_ADMIN';
}

export function canDeactivateOrDemoteUser(
  allUsers: Pick<UserRecord, 'id' | 'role' | 'status'>[],
  targetUserId: string,
  nextRole: UserRecord['role'],
  nextStatus: UserRecord['status'],
): { allowed: boolean; reason?: string } {
  const target = allUsers.find((u) => u.id === targetUserId);
  if (!target) {
    return { allowed: false, reason: 'Target user not found.' };
  }
  const isCurrentlyActiveSuperAdmin = target.role === 'SUPER_ADMIN' && target.status === 'ACTIVE';
  const remainsActiveSuperAdmin = nextRole === 'SUPER_ADMIN' && nextStatus === 'ACTIVE';

  if (isCurrentlyActiveSuperAdmin && !remainsActiveSuperAdmin) {
    const otherActiveSuperAdmins = allUsers.filter(
      (u) => u.id !== targetUserId && u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE',
    );
    if (otherActiveSuperAdmins.length === 0) {
      return {
        allowed: false,
        reason: 'Cannot deactivate or demote the last active Super Admin.',
      };
    }
  }
  return { allowed: true };
}

export function buildAuthContextUser(
  user: UserRecord,
  memberships: ProjectMembershipRecord[],
): AuthContextUser {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    email: user.email,
    name: user.name,
    assignedProjectIds: memberships
      .filter((m) => m.userId === user.id)
      .map((m) => m.projectId),
  };
}
