import React from 'react';
import { act } from 'react';
import { describe,it,expect,vi } from 'vitest';
// @ts-expect-error renderer types
import TestRenderer from 'react-test-renderer';
import {
    clearSessionAttachmentDraft,
    getSessionAttachmentDraft,
    transferSessionAttachmentDraft,
    useSessionAttachmentDraft,
} from './useSessionAttachmentDraft.web';
vi.mock('@/auth/accountRuntime',()=>({getActiveAccountKey:()=> 'test-account'}));
it('keeps source attachments after leaving and returning to a session',()=>{let value:any;let renderer:any;function Harness(){value=useSessionAttachmentDraft('unique-source');return null;}act(()=>{renderer=TestRenderer.create(<Harness/>);});const image:any={id:'image',uri:'blob:test',kind:'image'};act(()=>value.setImages([image]));act(()=>renderer.unmount());act(()=>{renderer=TestRenderer.create(<Harness/>);});expect(value.images).toEqual([image]);act(()=>renderer.unmount());clearSessionAttachmentDraft('unique-source');});
it('reads, clears, and transfers draft attachments without duplicating existing ids',()=>{
    const img1:any={id:'img-1',uri:'blob:1',kind:'image'};
    const img2:any={id:'img-2',uri:'blob:2',kind:'image'};
    let draft:any;
    let target:any;
    let renderer:any;
    function Harness(){draft=useSessionAttachmentDraft('draft-key-1');target=useSessionAttachmentDraft('session-target-1');return null;}
    act(()=>{renderer=TestRenderer.create(<Harness/>);});
    act(()=>{draft.setImages([img1,img2]);target.setImages([img1]);});
    expect(getSessionAttachmentDraft('draft-key-1')).toEqual([img1,img2]);
    act(()=>transferSessionAttachmentDraft('draft-key-1','session-target-1'));
    expect(getSessionAttachmentDraft('draft-key-1')).toEqual([]);
    expect(target.images).toEqual([img1,img2]);
    act(()=>clearSessionAttachmentDraft('session-target-1'));
    expect(getSessionAttachmentDraft('session-target-1')).toEqual([]);
    expect(target.images).toEqual([]);
    act(()=>renderer.unmount());
});
