import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  v2 as cloudinary,
  type UploadApiOptions,
  type UploadApiResponse,
} from 'cloudinary';
import { detectFileKind, type FileKind } from './file-type.js';

const DOCUMENT_LINK_SECONDS = 5 * 60;

// All file storage goes through this one service (Cloudinary), so the
// provider can be swapped and tests can replace it with a fake.
// - Listing photos are public uploads with a normal URL.
// - Professionals' ID documents are PRIVATE uploads (RA 10173): no public URL
//   exists, and admins get a download link that expires after 5 minutes.
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  // Throws 400 unless the file's real content is one of the allowed kinds
  checkKind(file: Express.Multer.File | undefined, allowed: FileKind[]) {
    if (!file) throw new BadRequestException('Attach the file as "file".');
    const kind = detectFileKind(file.buffer);
    if (!kind || !allowed.includes(kind)) {
      throw new BadRequestException(
        `The file must be one of: ${allowed.join(', ')}.`,
      );
    }
    return kind;
  }

  async uploadListingImage(file: Express.Multer.File): Promise<string> {
    const result = await this.upload(file.buffer, {
      folder: 'kayahomes/listings',
      resource_type: 'image',
    });
    return result.secure_url;
  }

  // Returns the stored reference ("<public id>.<format>"), not a URL
  async uploadPrivateDocument(file: Express.Multer.File): Promise<string> {
    const result = await this.upload(file.buffer, {
      folder: 'kayahomes/documents',
      type: 'private',
      resource_type: 'image', // Cloudinary stores PDFs as images too
    });
    return `${result.public_id}.${result.format}`;
  }

  documentDownloadLink(reference: string) {
    this.ensureConfigured();
    const dot = reference.lastIndexOf('.');
    const expiresAt = Math.floor(Date.now() / 1000) + DOCUMENT_LINK_SECONDS;
    const url = cloudinary.utils.private_download_url(
      reference.slice(0, dot),
      reference.slice(dot + 1),
      { type: 'private', expires_at: expiresAt },
    );
    return { url, expiresAt: new Date(expiresAt * 1000) };
  }

  // Best effort: a file left behind in storage is logged, not an error.
  // Both return whether the file is gone (deleted, or already missing), so
  // the retention job only records a deletion that really happened.
  async deleteListingImage(url: string): Promise<boolean> {
    const publicId = url.match(/\/upload\/(?:v\d+\/)?(.+)\.[a-z0-9]+$/i)?.[1];
    if (!publicId) return false;
    return this.destroy(publicId, 'upload');
  }

  async deleteDocument(reference: string): Promise<boolean> {
    return this.destroy(
      reference.slice(0, reference.lastIndexOf('.')),
      'private',
    );
  }

  // invalidate: also clears the CDN's cached copy; without it a deleted
  // listing photo kept loading from its public URL (seen in the live test)
  private async destroy(publicId: string, type: string): Promise<boolean> {
    try {
      this.ensureConfigured();
      const { result } = await cloudinary.uploader.destroy(publicId, {
        type,
        invalidate: true,
      });
      return result === 'ok' || result === 'not found';
    } catch (error) {
      this.logger.warn(`Could not delete ${publicId}: ${String(error)}`);
      return false;
    }
  }

  private ensureConfigured() {
    // Stand-in until CLOUDINARY_URL is filled in: uploads answer 503
    const url = process.env.CLOUDINARY_URL;
    if (!url?.startsWith('cloudinary://') || url.includes('API_KEY')) {
      throw new ServiceUnavailableException(
        "File storage isn't configured yet.",
      );
    }
  }

  private upload(
    buffer: Buffer,
    options: UploadApiOptions,
  ): Promise<UploadApiResponse> {
    this.ensureConfigured();
    return new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(options, (error, result) => {
          if (error || !result) {
            this.logger.error(`Upload failed: ${error?.message}`);
            reject(
              new ServiceUnavailableException(
                'The file could not be stored. Try again later.',
              ),
            );
          } else resolve(result);
        })
        .end(buffer);
    });
  }
}
