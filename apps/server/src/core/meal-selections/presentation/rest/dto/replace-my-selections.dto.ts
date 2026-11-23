import {
  IReplaceMySelectionsDay,
  IReplaceMySelectionsForWindow,
} from '@food-up/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsString,
  ValidateNested,
} from 'class-validator';

export class ReplaceMySelectionsDayDto implements IReplaceMySelectionsDay {
  @ApiProperty({ description: 'ISO date string (YYYY-MM-DD)' })
  @IsDateString()
  date: string;

  @ApiProperty({ description: 'True to skip the day (no meals)' })
  @IsBoolean()
  skipped: boolean;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  menuItemIds: string[];
}

export class ReplaceMySelectionsDto implements IReplaceMySelectionsForWindow {
  @ApiProperty({ type: [ReplaceMySelectionsDayDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReplaceMySelectionsDayDto)
  days: ReplaceMySelectionsDayDto[];
}
