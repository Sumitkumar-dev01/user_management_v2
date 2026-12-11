export const roleSelect = { id: true, name: true, description: true } as const;
export const permissionSelect = {
  id: true, name: true, description: true, resource: true, action: true,
} as const;
