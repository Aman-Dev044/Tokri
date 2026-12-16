import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';

import { Role } from '../../common/constants/roles.enum';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  CurrentUser,
  JwtUser,
} from '../../common/decorators/current-user.decorator';
import { Paginated } from '../../common/dto/paginated';
import { AuditInterceptor } from '../../common/interceptors/audit.interceptor';
import { PresignedUpload } from '../vendor/catalog/images.service';
import {
  AdminListBannersQueryDto,
  CreateBannerDto,
  ListPublicBannersQueryDto,
  PresignBannerImageDto,
  UpdateBannerDto,
} from './banners.dto';
import { AdminBannerRow, BannersService, PublicBanner } from './banners.service';

/** `GET /banners` — the live promotional set, for the customer apps. */
@ApiTags('banners')
@Controller('banners')
export class PublicBannersController {
  constructor(private readonly banners: BannersService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Live promotional banners',
    description:
      'Active and inside their window, highest `priority` first. ' +
      '`placement` defaults to `home`. With `vendorId`, only that store’s ' +
      'banners plus platform-wide ones. A store banner disappears while ' +
      'the store is not approved. Display-only: a banner never carries a ' +
      'discount — `link.type = coupon` points at a code from `GET /coupons`.',
  })
  list(@Query() query: ListPublicBannersQueryDto): Promise<Paginated<PublicBanner>> {
    return this.banners.listPublic(query);
  }
}

/**
 * `/admin/banners` — the CMS. ADMIN and above; every write is audited
 * with a before/after.
 */
@ApiTags('admin/banners')
@ApiBearerAuth()
@Controller('admin/banners')
@Roles(Role.ADMIN)
@UseInterceptors(AuditInterceptor)
export class AdminBannersController {
  constructor(private readonly banners: BannersService) {}

  @Get()
  @ApiOperation({
    summary: 'Every banner, live ones first',
    description: 'Filter by `placement`, `isActive` or derived `state`.',
  })
  list(@Query() query: AdminListBannersQueryDto): Promise<Paginated<AdminBannerRow>> {
    return this.banners.adminList(query);
  }

  @Post('image-upload')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Presigned S3 PUT for a banner image',
    description:
      'PUT the file to `uploadUrl` with the returned headers, then save ' +
      '`publicUrl` as the banner’s `imageUrl`. 503 while object storage ' +
      'is not configured — paste an https image URL instead.',
  })
  @ApiServiceUnavailableResponse({ description: 'Object storage not configured.' })
  presign(@Body() dto: PresignBannerImageDto): PresignedUpload {
    return this.banners.presignImage(dto.contentType, dto.sizeBytes);
  }

  @Get(':id')
  @ApiNotFoundResponse({ description: 'No such banner.' })
  findOne(@Param('id') id: string): Promise<AdminBannerRow> {
    return this.banners.findOne(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a banner' })
  create(
    @Body() dto: CreateBannerDto,
    @CurrentUser() actor: JwtUser,
  ): Promise<AdminBannerRow> {
    return this.banners.create(dto, actor);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a banner (switch it off with `isActive: false`)' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBannerDto,
    @CurrentUser() actor: JwtUser,
  ): Promise<AdminBannerRow> {
    return this.banners.update(id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a banner' })
  remove(@Param('id') id: string, @CurrentUser() actor: JwtUser): Promise<void> {
    return this.banners.remove(id, actor);
  }
}
