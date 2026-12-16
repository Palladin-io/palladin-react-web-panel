export const MAXIMUM_ICON_DIMENSION = 2_048

export async function validatePresentationAssetDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap !== 'function') throw new Error('Secure image validation is unavailable')
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(blob)
    if (bitmap.width < 1 || bitmap.height < 1
      || bitmap.width > MAXIMUM_ICON_DIMENSION || bitmap.height > MAXIMUM_ICON_DIMENSION) {
      throw new Error('Icon dimensions exceed limit')
    }
    return { width: bitmap.width, height: bitmap.height }
  } catch (error) {
    if (error instanceof Error && error.message === 'Icon dimensions exceed limit') throw error
    throw new Error('Icon image is corrupt')
  } finally {
    bitmap?.close()
  }
}
