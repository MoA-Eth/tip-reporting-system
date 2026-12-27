import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { RolePermissionsController } from './role-permissions.controller.js';
import { RolePermissionsService } from './role-permissions.service.js';
import { SessionGuard } from './session.guard.js';
import { StaffTexts } from './staff-texts.js';

@Module({
  controllers: [AuthController, RolePermissionsController],
  providers: [AuthService, SessionGuard, RolePermissionsService, StaffTexts],
  exports: [AuthService, SessionGuard, RolePermissionsService, StaffTexts],
})
export class AuthModule {}
