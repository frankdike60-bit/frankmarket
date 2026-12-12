import { supabase } from './supabaseClient.js'

// Limits. The 50 MB video limit is the maximum the Supabase free plan allows for one file; the database and the
// storage bucket enforce it again on the server.
export const MAX_PHOTOS = 6
export const MAX_VIDEOS = 3
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024   // original photo; it is resized before upload
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp'
export const VIDEO_ACCEPT = 'video/mp4,video/quicktime'

const PHOTO_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const VIDEO_EXT = { mp4: 'video/mp4', mov: 'video/quicktime' }

const extOf = (name) => (String(name).split('.').pop() || '').toLowerCase()

export function formatBytes(n) {
  if (!Number.isFinite(n)) return ''
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

// Returns { type } for an acceptable photo, or { error } with a message a seller can act on.
export function checkPhoto(file) {
  const ok = Object.values(PHOTO_EXT)
  const type = ok.includes(file.type) ? file.type : (!file.type ? PHOTO_EXT[extOf(file.name)] : null)
  if (!type) return { error: `${file.name}: only JPG, PNG and WebP photos are allowed.` }
  if (file.size === 0) return { error: `${file.name}: this file is empty.` }
  if (file.size > MAX_PHOTO_BYTES) return { error: `${file.name}: this photo is ${formatBytes(file.size)}. Photos can be up to ${formatBytes(MAX_PHOTO_BYTES)}.` }
  return { type }
}

export function checkVideo(file) {
  const ok = Object.values(VIDEO_EXT)
  const type = ok.includes(file.type) ? file.type : (!file.type || file.type === 'application/octet-stream' ? VIDEO_EXT[extOf(file.name)] : null)
  if (!type) return { error: `${file.name}: only MP4 and MOV videos are allowed.` }
  if (file.size === 0) return { error: `${file.name}: this file is empty.` }
  if (file.size > MAX_VIDEO_BYTES) {
    return { error: `${file.name}: this video is ${formatBytes(file.size)}. Videos can be up to ${formatBytes(MAX_VIDEO_BYTES)}. Record a shorter clip (15 to 30 seconds is plenty) or choose a lower video quality.` }
  }
  return { type }
}

function friendlyUploadError(status, body) {
  const msg = String(body?.message || body?.error || '')
  if (status === 413 || /exceeded the maximum allowed size|too large/i.test(msg)) return 'This file is bigger than the allowed size (photos 5 MB after resizing, videos 50 MB).'
  if (/mime type|not supported|invalid_mime/i.test(msg)) return 'This file type is not allowed. Use JPG, PNG or WebP for photos and MP4 or MOV for videos.'
  if (/bucket not found/i.test(msg)) return 'Video storage has not been set up yet. The platform admin must run the latest database update first.'
  if (status === 401 || status === 403 || /row-level security|jwt|unauthorized/i.test(msg)) return 'You are not allowed to upload here. Please log out, log in again and retry.'
  if (status === 429) return 'Too many uploads at once. Wait a moment and try again.'
  return msg || `Upload failed (error ${status}). Please try again.`
}

// Uploads one file to Supabase Storage with a real progress callback (0 to 100), using the signed-in seller's session.
export async function uploadToBucket(bucket, path, blob, contentType, onProgress) {
  if (!supabase) throw new Error('The backend is not connected.')
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (!token) throw new Error('Your login has expired. Please log in again, then retry.')
  const base = import.meta.env.VITE_SUPABASE_URL
  const url = `${base}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`
  const form = new FormData()
  form.append('cacheControl', '31536000')
  form.append('', new File([blob], 'upload', { type: contentType }))
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('apikey', import.meta.env.VITE_SUPABASE_ANON_KEY)
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100))) }
    xhr.onerror = () => reject(new Error('Network problem while uploading. Check your internet connection and try again.'))
    xhr.ontimeout = () => reject(new Error('The upload took too long. Check your connection and try again.'))
    xhr.onload = () => {
      let body = null
      try { body = JSON.parse(xhr.responseText) } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) { if (onProgress) onProgress(100); resolve() } else reject(new Error(friendlyUploadError(xhr.status, body)))
    }
    xhr.send(form)
  })
}

// First-frame picture of a video, used as the poster so product pages stay light. Returns null if the browser cannot decode it.
export async function makeVideoPoster(file, maxSide = 800) {
  const url = URL.createObjectURL(file)
  try {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.src = url
    const wait = (event) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 8000)
      video.addEventListener(event, () => { clearTimeout(t); resolve() }, { once: true })
      video.addEventListener('error', () => { clearTimeout(t); reject(new Error('decode')) }, { once: true })
    })
    await wait('loadeddata')
    const target = Math.min(0.5, (video.duration || 1) / 2)
    if (target > 0) { video.currentTime = target; await wait('seeked') }
    if (!video.videoWidth) return null
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
