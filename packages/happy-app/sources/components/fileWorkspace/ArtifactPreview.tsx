import * as React from 'react';
import { ScrollView, View } from 'react-native';
import type { ArtifactReadResult } from '@slopus/happy-wire';
import { AnnotatableFile } from '@/components/annotations/MessageAnnotations';
import type { FileReference } from './context';
import { MarkdownView } from '@/components/markdown/MarkdownView';
import { type MarkdownBlock, parseReadOnlyMarkdown } from '@/components/markdown/parseMarkdown';
import { resolvePreviewPath } from './previewResources';
import { HtmlFilePreview } from './HtmlFilePreview';
import type { VersionController } from './versionController';
import { documentBodyStyle, documentScrollStyle } from './documentPresentation';
/** Both entry and resources come from the same immutable read; no working-file fallback. */
export function ArtifactPreview({sessionId,versions,value,onReady,annotationFile=null}:{sessionId:string;versions:VersionController;value:ArtifactReadResult;annotationFile?:FileReference|null;onReady?:(ready:boolean)=>void}) {
 const reader=React.useMemo(()=>versions.reader(value),[versions,value]);
 const [images,setImages]=React.useState<Record<string,string|null>|null>(null);
 const path=versions.root+'/'+value.manifest.entryPath;
 React.useEffect(()=>{
  let cancelled=false;const blobs:string[]=[];setImages(null);onReady?.(false);
  if(value.artifact.kind!=='markdown')return;
  const collectImageUrls = (blocks: MarkdownBlock[]): string[] => blocks.flatMap(b => b.type === 'image' ? [b.url] : b.type === 'blockquote' ? collectImageUrls(b.blocks) : []);
  const urls=[...new Set(collectImageUrls(parseReadOnlyMarkdown(value.entryContent, {allowImages:true})))];
  void Promise.all(urls.map(async url=>{
   if(/^data:image\/(png|jpeg|gif|webp);base64,/i.test(url))return [url,url] as const;
   try {
    const resolved=resolvePreviewPath(url,path,versions.root);
    const bytes=await reader(resolved.path);const mime=value.manifest.files.find(f=>versions.root+'/'+f.path===resolved.path)?.mime;
    if(!mime?.startsWith('image/'))throw new Error('NOT_IMAGE');
    const object=URL.createObjectURL(new Blob([bytes as BlobPart],{type:mime}));blobs.push(object);return [url,object] as const;
   }catch{return [url,null] as const;}
  })).then(entries=>{if(cancelled)blobs.forEach(u=>URL.revokeObjectURL(u));else {setImages(Object.fromEntries(entries));onReady?.(entries.every(([,value])=>value!==null));}});
  return()=>{cancelled=true;blobs.forEach(u=>URL.revokeObjectURL(u));};
 },[value,path,reader,versions.root,onReady]);
 if(value.artifact.kind==='html')return <HtmlFilePreview sessionId={sessionId} path={path} root={versions.root} content={value.entryContent} readBytes={reader} onReady={onReady}/>;
 return <ScrollView style={{flex:1}} contentContainerStyle={documentScrollStyle}><View testID="workspace-document-body" style={documentBodyStyle}><AnnotatableFile sessionId={sessionId} file={annotationFile}><MarkdownView markdown={value.entryContent} typography="document" readOnly sessionId={sessionId} annotationTargets={!!annotationFile} imageUrls={images ?? undefined}/></AnnotatableFile></View></ScrollView>;
}
