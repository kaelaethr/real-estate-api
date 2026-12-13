import { Logger } from '@nestjs/common';
import { StorageService } from './storage.service.js';

// Replace the Cloudinary SDK with a fake so nothing leaves the machine
const { destroy } = vi.hoisted(() => ({ destroy: vi.fn() }));
vi.mock('cloudinary', () => ({
  v2: { uploader: { destroy } },
}));

describe('StorageService deletes', () => {
  let storage: StorageService;

  beforeEach(() => {
    vi.stubEnv('CLOUDINARY_URL', 'cloudinary://key:secret@test-cloud');
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    destroy.mockReset().mockResolvedValue({ result: 'ok' });
    storage = new StorageService();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('deletes a listing photo and clears the CDN copy', async () => {
    await expect(
      storage.deleteListingImage(
        'https://res.cloudinary.com/test-cloud/image/upload/v123/kayahomes/listings/abc.png',
      ),
    ).resolves.toBe(true);
    expect(destroy).toHaveBeenCalledWith('kayahomes/listings/abc', {
      type: 'upload',
      invalidate: true,
    });
  });

  it('deletes a private document and clears the CDN copy', async () => {
    await expect(
      storage.deleteDocument('kayahomes/documents/xyz.pdf'),
    ).resolves.toBe(true);
    expect(destroy).toHaveBeenCalledWith('kayahomes/documents/xyz', {
      type: 'private',
      invalidate: true,
    });
  });

  it('counts an already-missing file as gone', async () => {
    destroy.mockResolvedValue({ result: 'not found' });
    await expect(
      storage.deleteDocument('kayahomes/documents/xyz.pdf'),
    ).resolves.toBe(true);
  });

  it('reports failure instead of throwing when Cloudinary errors', async () => {
    destroy.mockRejectedValue(new Error('network down'));
    await expect(
      storage.deleteDocument('kayahomes/documents/xyz.pdf'),
    ).resolves.toBe(false);
  });
});
