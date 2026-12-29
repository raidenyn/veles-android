// The part of `yazl` that the package tests use; the package ships no types.
declare module 'yazl' {
    interface ZipFile {
        outputStream: NodeJS.ReadableStream;
        addBuffer(content: Buffer, path: string): void;
        addEmptyDirectory(path: string): void;
        end(): void;
    }
    const yazl: { ZipFile: new () => ZipFile };
    export default yazl;
}
