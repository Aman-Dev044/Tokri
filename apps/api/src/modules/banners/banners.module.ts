import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { Banner, BannerSchema } from '../../database/schemas/banner.schema';
import { Category, CategorySchema } from '../../database/schemas/category.schema';
import { Vendor, VendorSchema } from '../../database/schemas/vendor.schema';
import { AdminAuditModule } from '../admin/audit/audit.module';
import { VendorImagesService } from '../vendor/catalog/images.service';
import { AdminBannersController, PublicBannersController } from './banners.controller';
import { BannersService } from './banners.service';

/**
 * The promotional banner CMS: `GET /banners` (public) and
 * `/admin/banners` (ADMIN).
 *
 * `VendorImagesService` is bound locally rather than imported from the
 * vendor module: it is stateless (it reads `ConfigService` per call), and
 * importing `VendorModule` here would drag every vendor controller into a
 * module that needs one presign method.
 */
@Module({
  imports: [
    AdminAuditModule,
    MongooseModule.forFeature([
      { name: Banner.name, schema: BannerSchema },
      { name: Vendor.name, schema: VendorSchema },
      { name: Category.name, schema: CategorySchema },
    ]),
  ],
  controllers: [PublicBannersController, AdminBannersController],
  providers: [BannersService, VendorImagesService],
})
export class BannersModule {}
