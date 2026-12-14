import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessProject,
  canDeactivateOrDemoteUser,
  canEditOrVoidTransaction,
  canGenerateOrganizationReports,
  canInitiateTransfer,
  canManageProjects,
  canManageUsers,
  canViewDonor,
  canViewProjectFinances,
  canViewTransaction,
  type AuthContextUser,
} from './rbac.js';

const superAdmin: AuthContextUser = {
  id: 'u_super',
  role: 'SUPER_ADMIN',
  status: 'ACTIVE',
  email: 'super@org.lk',
  name: 'Super Admin',
  assignedProjectIds: [],
};

const admin: AuthContextUser = {
  id: 'u_admin',
  role: 'ADMIN',
  status: 'ACTIVE',
  email: 'admin@org.lk',
  name: 'Project Admin',
  assignedProjectIds: ['prj_1'],
};

const regularUser: AuthContextUser = {
  id: 'u_vol1',
  role: 'USER',
  status: 'ACTIVE',
  email: 'vol1@org.lk',
  name: 'Volunteer 1',
  assignedProjectIds: ['prj_1'],
};

const disabledUser: AuthContextUser = {
  id: 'u_disabled',
  role: 'ADMIN',
  status: 'INACTIVE',
  email: 'old@org.lk',
  name: 'Disabled Admin',
  assignedProjectIds: ['prj_1'],
};

test('User cannot access unassigned projects, other users transactions, project finances, or transfers', () => {
  assert.equal(canAccessProject(regularUser, 'prj_1'), true);
  assert.equal(canAccessProject(regularUser, 'prj_2'), false);
  assert.equal(canViewTransaction(regularUser, { projectId: 'prj_1', createdBy: 'u_vol1' }), true);
  assert.equal(canViewTransaction(regularUser, { projectId: 'prj_1', createdBy: 'u_vol2' }), false);
  assert.equal(canViewProjectFinances(regularUser, 'prj_1'), false);
  assert.equal(canInitiateTransfer(regularUser, 'prj_1'), false);
  assert.equal(canViewDonor(regularUser, { projectId: 'prj_1', createdBy: 'u_vol2' }), false);
  assert.equal(canViewDonor(regularUser, { projectId: 'prj_1', createdBy: 'u_vol1' }), true);
});

test('Admin can access assigned projects & transfers, but cannot access unassigned projects or manage users/projects', () => {
  assert.equal(canAccessProject(admin, 'prj_1'), true);
  assert.equal(canAccessProject(admin, 'prj_2'), false);
  assert.equal(canViewProjectFinances(admin, 'prj_1'), true);
  assert.equal(canViewProjectFinances(admin, 'prj_2'), false);
  assert.equal(canInitiateTransfer(admin, 'prj_1'), true);
  assert.equal(canInitiateTransfer(admin, 'prj_2'), false);
  assert.equal(canViewTransaction(admin, { projectId: 'prj_1', createdBy: 'u_vol1' }), true);
  assert.equal(canManageProjects(admin), false);
  assert.equal(canManageUsers(admin), false);
  assert.equal(canGenerateOrganizationReports(admin), false);
});

test('Super Admin has organization-wide access across all projects and management controls', () => {
  assert.equal(canAccessProject(superAdmin, 'prj_999'), true);
  assert.equal(canViewProjectFinances(superAdmin, 'prj_999'), true);
  assert.equal(canManageProjects(superAdmin), true);
  assert.equal(canManageUsers(superAdmin), true);
  assert.equal(canGenerateOrganizationReports(superAdmin), true);
});

test('Disabled user is denied access to all operations', () => {
  assert.equal(canAccessProject(disabledUser, 'prj_1'), false);
  assert.equal(canViewProjectFinances(disabledUser, 'prj_1'), false);
  assert.equal(canInitiateTransfer(disabledUser, 'prj_1'), false);
});

test('Completed or archived projects block financial edits and voids for everyone', () => {
  const res = canEditOrVoidTransaction(
    superAdmin,
    { projectId: 'prj_1', createdBy: 'u_vol1', status: 'POSTED' },
    { status: 'COMPLETED' },
  );
  assert.equal(res.allowed, false);

  const activeRes = canEditOrVoidTransaction(
    regularUser,
    { projectId: 'prj_1', createdBy: 'u_vol1', status: 'POSTED' },
    { status: 'ACTIVE' },
  );
  assert.equal(activeRes.allowed, true);

  const otherUserRes = canEditOrVoidTransaction(
    regularUser,
    { projectId: 'prj_1', createdBy: 'u_vol2', status: 'POSTED' },
    { status: 'ACTIVE' },
  );
  assert.equal(otherUserRes.allowed, false);
});

test('Last active Super Admin cannot be deactivated or demoted', () => {
  const onlyOne = [
    { id: 'u_super', role: 'SUPER_ADMIN' as const, status: 'ACTIVE' as const },
    { id: 'u_admin', role: 'ADMIN' as const, status: 'ACTIVE' as const },
  ];
  assert.equal(canDeactivateOrDemoteUser(onlyOne, 'u_super', 'SUPER_ADMIN', 'INACTIVE').allowed, false);
  assert.equal(canDeactivateOrDemoteUser(onlyOne, 'u_super', 'ADMIN', 'ACTIVE').allowed, false);

  const twoSupers = [
    ...onlyOne,
    { id: 'u_super2', role: 'SUPER_ADMIN' as const, status: 'ACTIVE' as const },
  ];
  assert.equal(canDeactivateOrDemoteUser(twoSupers, 'u_super', 'ADMIN', 'ACTIVE').allowed, true);
});
