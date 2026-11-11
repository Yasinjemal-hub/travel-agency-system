import { SetMetadata } from '@nestjs/common';
import { PermissionAction, ResourceArea } from '../constants/permissions.matrix';

export interface RequiredPermission {
  area: ResourceArea;
  action: PermissionAction;
}

export const PERMISSION_CHECK_KEY = 'required_permission';
export const RequirePermission = (area: ResourceArea, action: PermissionAction) =>
  SetMetadata(PERMISSION_CHECK_KEY, { area, action });

