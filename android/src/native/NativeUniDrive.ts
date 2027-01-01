import type { CodegenTypes, TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

/** What Kotlin does for the React side. Lists and objects travel as JSON text. */
export interface Spec extends TurboModule {
  load(): Promise<string>
  save(values: string): Promise<void>
  checkServer(address: string): Promise<string>

  pickAndUpload(folderId: string | null): Promise<number>
  download(path: string, name: string, body: string | null): void
  transfers(): Promise<string>
  cancel(id: string): void
  clearFinished(): void
  openDownloaded(id: string): Promise<void>

  shared(): Promise<string>
  uploadShared(folderId: string | null): void
  dropShared(): void

  preview(fileId: string, name: string, mimeType: string): void
  /** The address of a small picture on this phone, or null when there is none. */
  thumbnail(fileId: string, sizeBytes: number): Promise<string | null>
  copy(text: string): void
  browse(url: string): Promise<void>
  canLock(): Promise<boolean>
  unlock(): Promise<boolean>

  readonly onTransfers: CodegenTypes.EventEmitter<string>
  readonly onShared: CodegenTypes.EventEmitter<string>
}

export default TurboModuleRegistry.getEnforcing<Spec>('UniDrive')
