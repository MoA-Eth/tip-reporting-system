import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ForgotPasswordDto {
  @ApiProperty({ example: 'teamlead@moa.gov.et' })
  @Transform(trim)
  @IsEmail({}, { message: 'Enter your email address, like name@moa.gov.et' })
  @MaxLength(254)
  email: string;
}

/** Length and strength of the new password are checked in AuthService (passwordProblems). */
export class ResetWithCodeDto extends ForgotPasswordDto {
  @ApiProperty({ example: '123456', description: 'The 6-digit code sent by SMS' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s/g, '') : value,
  )
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code from the text message' })
  code: string;

  @ApiProperty({ minLength: 12, maxLength: 128 })
  @IsString()
  @MinLength(1, { message: 'Enter a new password' })
  @MaxLength(256)
  newPassword: string;
}
