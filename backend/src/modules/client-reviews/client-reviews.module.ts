import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FileStorage } from '../../common/storage/file-storage.service.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import {
  ClientReviewsController,
  PreviousWorksController,
  PublicClientReviewsController,
  PublicPreviousWorksController,
} from './client-reviews.controller.js';
import { ClientReviewsService } from './client-reviews.service.js';
import { ClientReviewAttachment } from './entities/client-review-attachment.entity.js';
import { ClientReview } from './entities/client-review.entity.js';
import { ReviewUploadStorage } from './review-upload.storage.js';

// Client reviews (testimonials) and previous works, with their attachments:
// written by the OWNER, the published ones read by the website. Uploads of
// this module stream to disk (ReviewUploadStorage): a video is up to 200 MB,
// too large to hold in memory like the other modules' 5 MB files.
@Module({
  imports: [
    TypeOrmModule.forFeature([ClientReview, ClientReviewAttachment]),
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        storage: new ReviewUploadStorage(new FileStorage(config)),
      }),
    }),
  ],
  controllers: [
    ClientReviewsController,
    PreviousWorksController,
    PublicClientReviewsController,
    PublicPreviousWorksController,
  ],
  providers: [ClientReviewsService, FileStorage],
})
export class ClientReviewsModule {}
