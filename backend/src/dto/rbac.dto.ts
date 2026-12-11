export interface PermissionDto {
  id: number;
  name: string;
  resource: string;
  action: string;
  description: string | null;
}

export interface RoleDto {
  id: number;
  name: string;
  description: string | null;
}

export interface BootstrapSuperAdminDto {
  name: string;
  email: string;
  password: string;
}
