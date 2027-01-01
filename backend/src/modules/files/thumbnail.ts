import type { ConnectedAccount, File } from '@prisma/client'
import type { Response } from 'express'
import { google } from 'googleapis'
import { getAuthedGoogleClient, isGoogleNotFound } from '../google/google.service.js'
import { streamS3File } from '../s3/s3.service.js'
import { normalizeHeaders } from './stream-google-file.js'

type FileWithAccount = File & { connectedAccount: ConnectedAccount }

const THUMBNAIL_SIDE = 480
// S3 has no thumbnails, so an image is sent as it is when it is this small.
const SMALL_IMAGE_BYTES = 1_500_000n

// Google makes the thumbnails, for videos too. The link lives for some hours and may need the
// account's token, so the picture is fetched here instead of handing the link to the browser.
async function googleThumbnail(file: FileWithAccount) {
  try {
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    const { thumbnailLink } = (await drive.files.get({ fileId: file.providerFileId, fields: 'thumbnailLink' })).data
    if (!thumbnailLink) return null
    const response = await fetch(thumbnailLink.replace(/=s\d+$/, `=s${THUMBNAIL_SIDE}`), {
      headers: normalizeHeaders(await auth.getRequestHeaders()),
      signal: AbortSignal.timeout(15_000),
    })
    const type = response.headers.get('content-type') ?? ''
    if (!response.ok || !type.startsWith('image/')) return null
    return { type, data: Buffer.from(await response.arrayBuffer()) }
  } catch (error) {
    if (!isGoogleNotFound(error)) console.warn(`No thumbnail for file ${file.id}:`, error instanceof Error ? error.message : error)
    return null
  }
}

export async function sendThumbnail(file: FileWithAccount, res: Response) {
  if (file.provider === 'google_drive') {
    const thumbnail = await googleThumbnail(file)
    if (thumbnail) return res.set('Cache-Control', 'private, max-age=86400').type(thumbnail.type).send(thumbnail.data)
  } else if (file.mimeType.startsWith('image/') && file.sizeBytes <= SMALL_IMAGE_BYTES) {
    return streamS3File(file, undefined, res)
  }
  return res.status(404).json({ code: 'NO_THUMBNAIL', message: 'This file has no thumbnail.' })
}
