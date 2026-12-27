import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { StaffRole } from '../../../generated/prisma/index.js';
import { PageQueryDto, trimOrUndefined } from '../../common/paging.js';
import { normalizeEthiopianMobile } from '../../complaints/phone.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Blank becomes null, so a title can be cleared. */
const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

/** Blank clears the number; any common Ethiopian format becomes +2519... (or +2517...). */
const toMobile = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed ? (normalizeEthiopianMobile(trimmed) ?? trimmed) : null;
};

class PhoneField {
  @ApiPropertyOptional({
    example: '0911234567',
    description: 'Mobile number for password reset codes by SMS',
    nullable: true,
  })
  @IsOptional()
  @Transform(toMobile)
  @ValidateIf((_, value) => value !== null)
  @Matches(/^\+251[79]\d{8}$/, {
    message: 'Enter an Ethiopian mobile number, like 0911 234 567 or 0711 234 567',
  })
  phone?: string | null;
}

export class CreateUserDto extends PhoneField {
  @ApiProperty({ example: 'abebe.kebede@moa.gov.et' })
  @Transform(trim)
  @IsEmail({}, { message: 'Enter an email address like name@moa.gov.et' })
  @Length(3, 254)
  email: string;

  @ApiProperty({ example: 'Abebe Kebede' })
  @Transform(trim)
  @IsString()
  @Length(2, 150, { message: 'Enter the full name (2 to 150 characters)' })
  fullName: string;

  @ApiProperty({ enum: StaffRole })
  @IsEnum(StaffRole, { message: 'Choose a role' })
  role: StaffRole;

  @ApiPropertyOptional({ description: 'Position, e.g. "Legal officer"', nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(80, { message: 'The job title must be 80 characters or fewer' })
  jobTitle?: string | null;

  @ApiPropertyOptional({
    description: 'Required for case officers; ignored for other roles',
    nullable: true,
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a department' })
  workUnitId?: string | null;
}

export class UpdateUserDto extends PhoneField {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 150, { message: 'Enter the full name (2 to 150 characters)' })
  fullName?: string;

  @ApiPropertyOptional({ enum: StaffRole })
  @IsOptional()
  @IsEnum(StaffRole, { message: 'Choose a role' })
  role?: StaffRole;

  @ApiPropertyOptional({ description: 'Position, e.g. "Legal officer"', nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(80, { message: 'The job title must be 80 characters or fewer' })
  jobTitle?: string | null;

  @ApiPropertyOptional({
    description: 'Required for case officers; ignored for other roles',
    nullable: true,
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a department' })
  workUnitId?: string | null;

  @ApiPropertyOptional({ description: 'false disables the account and signs it out' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export const USER_STATUSES = [
  'active',
  'disabled',
  'locked',
  'awaiting_password',
  'reset_requested',
] as const;
export type UserStatusFilter = (typeof USER_STATUSES)[number];

export class ListUsersDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Part of a name or email address' })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: StaffRole })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsEnum(StaffRole)
  role?: StaffRole;

  @ApiPropertyOptional({
    enum: USER_STATUSES,
    description:
      'locked, awaiting_password and reset_requested only match accounts that can still sign in',
  })
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsIn(USER_STATUSES)
  status?: UserStatusFilter;
}
