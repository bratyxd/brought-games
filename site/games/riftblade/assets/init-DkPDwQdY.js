import{$,$n as e,Ct as at,Dt as ae,F as i,K as a,L as o,P as s,Q as c,Qn as l,St as u,Tn as d,U as f,V as p,X as m,Y,Z,_n as _,_t as v,bn as y,bt as b,ct as x,dr as S,dt as C,ft as w,g,gr as t,hr as D,i as ee,it as O,j,k,m as A,mt as te,nt,ot,q as ie,rr,rt,s as se,st,t as le,tr as M,tt,u as de,ut,vt as ue,wn as ne,wt as oe,xn as N,xt as it,yt as n}from"./index-8sxdnoks.js";import{B as re,C as ce,D as ct,E as lt,F as et,G as dt,H as en,I as tn,J as nn,K as rn,L as an,O as on,Q as sn,R as cn,S as ln,T as un,U as dn,V as er,W,X as tr,Y as nr,Z as r,_ as ir,a as ar,b as or,c as sr,d as cr,f as lr,g as ur,h as dr,i as ei,j as ti,l as ni,n as ri,o as ii,p as ai,q as oi,r as si,s as ci,t as li,u as ui,v as di,w as ea,x as ta,y as na,z as ra}from"./View3DGlobalData-DrmuAPUs.js";var ia=1,aa=0xffffffff,oa=class{data;_source;_texture;_capacity=0;constructor(e=256){this.ensureCapacity(e)}get texture(){return this._texture}get capacity(){return this._capacity}ensureCapacity(e){if(e<=this._capacity)return;let t=Math.max(256,this._capacity);for(;t<e;)t*=2;this._capacity=t;let n=Math.min(t,o),r=Math.ceil(t/n);this.data=new Uint32Array(n*r*ia).fill(aa),this._source?(this._source.resource=this.data,(this._source.width!==n||this._source.height!==r)&&this._source.resize(n,r)):(this._source=new rr({resource:this.data,width:n,height:r,format:`r32uint`,scaleMode:`nearest`,alphaMode:`no-premultiply-alpha`,label:`InstanceIndex`}),this._texture=new M({source:this._source}))}upload(e,t){e<t&&f(this._source,e,t)}unload(){this._source?.unload()}destroy(){this._texture&&(this._texture.destroy(!0),this._texture=null,this._source=null,this.data=null)}};function sa(e,t){if(e.type===`mat2x2<f32>`)return`mat2(uintBitsToFloat(${t}.xy), uintBitsToFloat(${t}.zw))`;let n=`${t}${e.swizzle}`;return e.scalar===`u32`?n:e.scalar===`i32`?`${e.type===`vec4<i32>`?`ivec4`:`int`}(${n})`:`uintBitsToFloat(${n})`}function F(e){let t=[];t.push(`${e.struct} ${e.name}(uint index) {`),t.push(`  int base = ${e.base};`),t.push(`  ${e.struct} m;`);for(let[n,r]of dr(e.fields,e.read)){t.push(`  uvec4 t${n} = ${e.load(`base + ${n}`)};`);for(let e of r)t.push(`  m.${e.name} = ${sa(e,`t${n}`)};`)}return t.push(`  return m;`),t.push(`}`),t.join(`
`)}var ca={collectData(e){if(!na(e.bits))return;let t=or(e.bits,`gl`,e.inputs.instanceLayout,e.template);e.bits=[...e.bits,function(e){let{layout:t,loaded:n,varyings:r}=e,i={},a=[`Instance instance = getInstance(renderInstance.x);`],o=[`Instance instance;`];for(let e of r){let n=t.struct[e],r=di(e),s=n===`vec4<f32>`?`floatBitsToUint(instance.${e})`:n===`vec4<i32>`?`uvec4(instance.${e})`:`instance.${e}`,c=n===`vec4<f32>`?`uintBitsToFloat(${r})`:n===`vec4<i32>`?`ivec4(${r})`:r;i[r]=`vec4<u32>`,a.push(`${r} = ${s};`),o.push(`instance.${e} = ${c};`)}return{name:`instanceAccess:${t.key}`,interStage:i,bindings:{pipe:{uInstanceStoreTexture:`texture_2d<u32>`}},gl:{vertex:{header:F({name:`getInstance`,struct:`Instance`,fields:t.struct,read:n,base:`int(index) * ${t.stride/4}`,load:e=>`texelFetch(uInstanceStoreTexture, ${p(e)}, 0)`}),storeAccess:a.join(`
  `)},fragment:r.length?{storeAccess:o.join(`
  `)}:void 0}}}(t)]}},la=[`x`,`y`,`z`,`w`],I=e=>({texel:e>>2,component:la[e&3]}),ua=I(16),da=I(18),eo=I(20),to=I(17),no={name:`meshPipeVertexGl`,gl:{vertex:{header:`
      uniform int uInstanceBase;

      uvec4 fetchStoreTexel(int texel) {
        return texelFetch(uMeshStoreTexture, ${p(`texel`)}, 0);
      }
      `,input:`
      int instanceSlot = uInstanceBase + gl_InstanceID;
      uvec4 renderInstance = texelFetch(uRenderInstanceTexture, ${p(`instanceSlot`)}, 0);

      int storeTexel = int(renderInstance.x) * 6;

      modelMatrix = uBatchWorldMatrix * mat4(
        uintBitsToFloat(fetchStoreTexel(storeTexel)),
        uintBitsToFloat(fetchStoreTexel(storeTexel + 1)),
        uintBitsToFloat(fetchStoreTexel(storeTexel + 2)),
        uintBitsToFloat(fetchStoreTexel(storeTexel + 3)));

      uvec4 indexLanes = fetchStoreTexel(storeTexel + ${ua.texel});
      float bonePitIndex = float(indexLanes.${ua.component});
      vec2 morphData = vec2(
        float(fetchStoreTexel(storeTexel + ${eo.texel}).${eo.component}),
        float(int(indexLanes.${da.component})));
      `}}},L={name:`materialRowGl`,gl:{vertex:{input:`vMaterialIndex = indexLanes.${to.component};`}}};function ro(e){let t=e?` * 2`:``;return{name:e?`morphTargetNormalGl`:`morphTargetGl`,bindings:{pipe:{uMorphTexture:`texture_2d<f32>`,uGeometryTexture:`texture_2d<u32>`}},gl:{vertex:{header:`
        vec4 fetchMorphTexel(int texel) {
          return texelFetch(uMorphTexture, ${p(`texel`)}, 0);
        }

        float fetchMorphWeight(int index) {
          return fetchMorphTexel(index >> 2)[index & 3];
        }

        uvec4 fetchGeometryMorphFacts(int geometryIndex) {
          int texel = geometryIndex * 2 + 1;
          return texelFetch(uGeometryTexture, ${p(`texel`)}, 0);
        }
      `,deform:`
        if (morphData.x != 0.0) {
          uvec4 morphFacts = fetchGeometryMorphFacts(int(morphData.y));
          int morphTargetCount = int(morphFacts.y);
          int vidLocal = gl_VertexID - int(morphFacts.z);
          int morphDeltaTexel = int(morphFacts.x) / 4 + vidLocal * morphTargetCount${t};
          int morphWeightIndex = int(morphData.x);
          vec3 morphedPosition = position.xyz;${e?`
          vec3 morphedNormal = normal;`:``}
          for (int morphIndex = 0; morphIndex < morphTargetCount; morphIndex++) {
            float morphWeight = fetchMorphWeight(morphWeightIndex + morphIndex);
            if (morphWeight != 0.0) {
              morphedPosition += fetchMorphTexel(morphDeltaTexel + morphIndex${t}).xyz * morphWeight;${e?`
              morphedNormal += fetchMorphTexel(morphDeltaTexel + morphIndex * 2 + 1).xyz * morphWeight;`:``}
            }
          }
          position = vec4(morphedPosition, position.w);${e?`
          normal = normalize(morphedNormal);`:``}
        }
      `}}}}var io=ro(!1),ao=ro(!0),oo={name:`skinningGl`,attributes:{aJoints:`uint8x4`,aWeights:`float32x4`},bindings:{pipe:{uBonePitTexture:`texture_2d<f32>`}},gl:{vertex:{header:`
        void getBoneRows(uint jointIndex, uint bonePitIndex, out vec4 r0, out vec4 r1, out vec4 r2) {
          int baseTexel = int(bonePitIndex + jointIndex) * 3;

          r0 = texelFetch(uBonePitTexture, ${p(`baseTexel`)}, 0);
          r1 = texelFetch(uBonePitTexture, ${p(`baseTexel + 1`)}, 0);
          r2 = texelFetch(uBonePitTexture, ${p(`baseTexel + 2`)}, 0);
        }
      `,deform:`
        vec4 skinRow0, skinRow1, skinRow2;
        vec4 b0, b1, b2;

        getBoneRows(uint(aJoints.x), uint(bonePitIndex), b0, b1, b2);
        skinRow0 = b0 * aWeights.x;
        skinRow1 = b1 * aWeights.x;
        skinRow2 = b2 * aWeights.x;

        getBoneRows(uint(aJoints.y), uint(bonePitIndex), b0, b1, b2);
        skinRow0 += b0 * aWeights.y;
        skinRow1 += b1 * aWeights.y;
        skinRow2 += b2 * aWeights.y;

        getBoneRows(uint(aJoints.z), uint(bonePitIndex), b0, b1, b2);
        skinRow0 += b0 * aWeights.z;
        skinRow1 += b1 * aWeights.z;
        skinRow2 += b2 * aWeights.z;

        getBoneRows(uint(aJoints.w), uint(bonePitIndex), b0, b1, b2);
        skinRow0 += b0 * aWeights.w;
        skinRow1 += b1 * aWeights.w;
        skinRow2 += b2 * aWeights.w;

        position = vec4(dot(skinRow0, position), dot(skinRow1, position), dot(skinRow2, position), position.w);
        normal = vec3(dot(skinRow0.xyz, normal), dot(skinRow1.xyz, normal), dot(skinRow2.xyz, normal));
        tangent = vec3(dot(skinRow0.xyz, tangent), dot(skinRow1.xyz, tangent), dot(skinRow2.xyz, tangent));
      `}}},R=[],so={name:`meshPipeGl`,bindings:{pipe:{uMeshStoreTexture:`texture_2d<u32>`,uRenderInstanceTexture:`texture_2d<u32>`,uBonePitTexture:`texture_2d<f32>`,uMorphTexture:`texture_2d<f32>`,uGeometryTexture:`texture_2d<u32>`,batchTransform:{uBatchWorldMatrix:`mat4x4<f32>`}}}};function z(e){let t=e.geometry;return R.length=0,R.push(so,no,tn(t.attributes.aPosition.format)),e._morph&&R.push(t.hasMorphNormals?ao:io),e.skeleton&&R.push(oo),R}var B=[ca];function co(e){return new ne({uMeshStoreTexture:m.source,uRenderInstanceTexture:m.source,uBonePitTexture:M.EMPTY.source,uMorphTexture:M.EMPTY.source,uGeometryTexture:m.source,batchTransform:e.batchTransform,uInstanceStoreTexture:m.source})}var lo={atlas:null,indexCount:void 0,firstIndex:void 0},uo=new Float32Array(24),es=class{batchTransform=new d({uBatchWorldMatrix:{value:new ae,type:`mat4x4<f32>`}},{isStatic:!0,ubo:!1});_materialSystem;constructor(e){this._materialSystem=e}build(e){let{renderables:t,list:n,globalBindGroup:r,passBit:i,batch:a,view3d:o}=e,{commandList:s,drawData:c}=n,l=t.count;if(l===0)return 0;s.clear(),this._ensureCapacity(n,l);let u=t.indices,d=t.items,f=n.glData.indexStaging,p=d[u[0]],m=p._passCache[i],Y=p.geometry._geometryAtlasAllocation||lo,Z=m.batchKey,_=Y.atlas?Y.atlas.geometry:p.geometry,v=m.shader,y=ee(Z,m.state),b=m.topology,x=p.material,S=m.bindsMaterial,C=0,w=0,g=0,$=x,D=!1;S&&s.captureMaterialTextures(x),f[0]=p._storeIndex;for(let e=1;e<l;e++){p=d[u[e]],m=p._passCache[i],f[e]=p._storeIndex;let t=m.batchKey,n=p.material,l=t!==Z;if(!l&&(!S||n===x))continue;let O=!l&&x._textureSetId===n._textureSetId;if(O){if(D){x=n;continue}if(s.count-g+2>16){s.count=g,C=w,D=!0;let e=d[u[w]];v=e._passCache[i].mergedShader??=this._materialSystem.compilePassShader(e.material,o.passByBit[i],o,z(e),{inputs:le(e),form:`merged`,bind:!1,plugins:B,instanceLayout:a.instanceStoreBuffer?.layout,materialRowBitGl:L}).shader,x=n;continue}}let j=s.next();j.geometry=_,j.shader=v,j.globalBindGroup=r,j.batchBindGroup=S?D?$._getMergedBindGroup():x._getBindGroup():void 0,j.state=y,j.topology=b,j.batchKey=Z,j.textureSetId=S?$._textureSetId:0,j.merged=S&&D,s.captureGeometry(_);let k=(s.count-1)*5,A=c.ensureCapacity(s.count);A[k]=Y.indexCount??(_.indexCount||_.indexBuffer.data.length),A[k+1]=e-C,A[k+2]=Y.firstIndex||0,A[k+3]=0,A[k+4]=C,C=e;let te=n!==x;x=n,O||(l&&(Y=p.geometry._geometryAtlasAllocation||lo,Z=t,_=Y.atlas?Y.atlas.geometry:p.geometry,y=ee(t,m.state),b=m.topology,S=m.bindsMaterial),v=m.shader,w=e,g=s.count,$=n,D=!1),S&&(te||l)&&(O?s.refreshMaterialBindings(n):s.captureMaterialTextures(n))}{let e=s.next();e.geometry=_,e.shader=v,e.globalBindGroup=r,e.batchBindGroup=S?D?$._getMergedBindGroup():x._getBindGroup():void 0,e.state=y,e.topology=b,e.batchKey=Z,e.textureSetId=S?$._textureSetId:0,e.merged=S&&D,s.captureGeometry(_);let t=(s.count-1)*5,n=c.ensureCapacity(s.count);n[t]=Y.indexCount??(_.indexCount||_.indexBuffer.data.length),n[t+1]=l-C,n[t+2]=Y.firstIndex||0,n[t+3]=0,n[t+4]=C}return s.endBuild(),n.glData.lastVisibilityDirtyId=-1,l}draw(e,t,n,r,i,a){let o=t.glData.indexTexture;if(!o)return;let s=r!==null&&n.cull!==`off`;(s||t.glData.lastVisibilityDirtyId!==n._visibilityDirtyId)&&this._compact(t,n,s?r:null,o),this.batchTransform.uniforms.uBatchWorldMatrix=n.renderData.worldTransform,this.batchTransform.update();let c=e.gl,l=e.shader,u=e.geometry,d=e.state,f=t.commandList,p=f.count,m=t.drawData.drawCalls;for(let e=0;e<p;e++){let t=e*5;if(m[t+1]===0||m[t]===0)continue;let n=f.commands[e];n.shader.groups[0]=n.globalBindGroup,n.shader.groups[1]=i.bindGroup,n.shader.groups[2]=a,n.batchBindGroup&&(n.shader.groups[3]=n.batchBindGroup),l.bind(n.shader),u.bind(n.geometry,l._activeProgram),n.state&&d.set(n.state);let r=l._getProgramData(l._activeProgram).uniformData.uInstanceBase?.location;r!==void 0&&c.uniform1i(r,m[t+4]),u.draw(n.topology,m[t],m[t+2],m[t+1])}}_compact(e,t,n,r){let i=e.glData,a=e.commandList.count,o=e.drawData.drawCalls,s=e.view.count,c=t.storeBuffer.visible;n!==null&&t._ensureSpheres();let l=t.storeBuffer.boundingSpheres,u=i.indexStaging,d=r.data,f=n===null?null:se(n.planesData,t.storeBuffer.data),p=f??uo,m=s,Y=0;for(let e=0;e<a;e++){let t=o[e*5+4],n=e+1<a?o[(e+1)*5+4]:s,r=t;for(let e=t;e<n;e++){let t=u[e];if(c[t]!==0){if(f!==null){let e=t*4,n=l[e+3];if(n>=0){let t=l[e],r=l[e+1],i=l[e+2];if(p[0]*t+p[1]*r+p[2]*i+p[3]<-n||p[4]*t+p[5]*r+p[6]*i+p[7]<-n||p[8]*t+p[9]*r+p[10]*i+p[11]<-n||p[12]*t+p[13]*r+p[14]*i+p[15]<-n||p[16]*t+p[17]*r+p[18]*i+p[19]<-n||p[20]*t+p[21]*r+p[22]*i+p[23]<-n)continue}}d[r]!==t&&(d[r]=t,r<m&&(m=r),Y=r+1),r++}}o[e*5+1]=r-t}r.upload(m,Y),e.glData.lastVisibilityDirtyId=t._visibilityDirtyId}_ensureCapacity(e,t){let n=e.glData,r=n.indexTexture??=new oa(Math.max(256,t));r.ensureCapacity(t),(!n.indexStaging||n.indexStaging.length<r.data.length)&&(n.indexStaging=new Uint32Array(r.data.length))}},ts=256,ns=8,rs=32,is=256*rs*ns*ts,as={"point-list":0,"line-list":1,"line-strip":2,"triangle-list":3,"triangle-strip":4},os=new Map,ss=0;function cs(e,t,n){var r,i;let a=((t.data*rs+t._blendModeId)*ns+as[n])*ts+(r=t.polygonOffset,(i=os.get(r))===void 0&&(i=ss++,os.set(r,i)),i);return e*is+a}var ls=class{bindGroup;_meshPipe;_view3d;_renderer;_lastAtlasBufferVersion=-1;_lastMorphStoreBufferVersion=-1;constructor(e,t){this._meshPipe=e,this._view3d=e.view3d,this._renderer=t,this.bindGroup=co(t.mesh3d.batcher)}computeBatchKey(e,t){let n=e._passCache[t];return cs(n.shader.uid,n.state,n.topology)}compilePassShader(e,t,n){return this._renderer.material3d.compilePassShader(e.material,n,this._view3d,z(e),{inputs:le(e),bind:!1,plugins:B,instanceLayout:t.instanceStoreBuffer?.layout,materialRowBitGl:L})}update(){let{atlasPool:e,geometryDataStoreBuffer:t,morphStoreBuffer:n}=this._renderer.mesh3d;e.update(),t.update(),(this._lastAtlasBufferVersion!==e.bufferVersion||this._lastMorphStoreBufferVersion!==n.bufferVersion)&&(this._lastAtlasBufferVersion=e.bufferVersion,this._lastMorphStoreBufferVersion=n.bufferVersion,this._meshPipe.invalidateDrawCaches());let r=this.bindGroup;r.setResource(this._meshPipe.bonePit.texture.source,`uBonePitTexture`),r.setResource(n.texture.source,`uMorphTexture`),r.setResource(t.texture.source,`uGeometryTexture`)}draw(e,t){let n=this._view3d,r=this._renderer,i=this._renderer.mesh3d.batcher,{passBit:a,cameraData:o,cullFrustum:s}=e,c=e.sort===`distance`,l=this.bindGroup;for(let u of this._meshPipe.batches){if(!u.renderData._worldVisible)continue;let d=u.drawLists[a];if(!d)continue;let f=d.view,p;f.count!==0&&(c?(u.isUserBatch?ar(f,o.position,u.storeBuffer.data,u.renderData.worldTransform):ii(f,u.storeBuffer.data,o.position),p=d.isDrawStale()||d.isOrderStale()):p=d.nextBuild(n._updateTick,!e.cacheable),p&&(d.claimDrawBuilt(),i.build({renderables:f,list:d,globalBindGroup:t.globalBindGroup,passBit:a,batch:u,view3d:n})),us(l,u,d),i.draw(r,d,u,s,o,l))}}destroy(){this.bindGroup.destroy()}};function us(e,t,n){e.setResource(t.storeBuffer.texture.source,`uMeshStoreTexture`),n.glData.indexTexture&&e.setResource(n.glData.indexTexture.texture.source,`uRenderInstanceTexture`),e.setResource(t.instanceStoreBuffer?.texture.source??m.source,`uInstanceStoreTexture`)}var ds=class{static extension={type:[D.WebGLSystem],name:`mesh3d`};_morphStoreBuffer=null;_geometryDataStoreBuffer=null;_atlasPool=null;_batcher=null;_renderer;constructor(e){this._renderer=e}createMeshAdaptor(e){return new ls(e,this._renderer)}get morphStoreBuffer(){return this._morphStoreBuffer??=new si}get geometryDataStoreBuffer(){return this._geometryDataStoreBuffer??=new ei}get atlasPool(){return this._atlasPool??=ci.from({rebaseIndices:!0})}get batcher(){return this._batcher??=new es(this._renderer.material3d)}destroy(){this._morphStoreBuffer?.destroy(),this._morphStoreBuffer=null,this._geometryDataStoreBuffer?.destroy(),this._geometryDataStoreBuffer=null,this._atlasPool=null,this._batcher=null}};function V(e){return Number.isInteger(e)?`${e}.0`:`${e}`}function H(e){var t;return{name:`shadowGl:${e}`,structs:{ShadowData:et},bindings:{global:{uShadowMap:`texture_depth_2d_array`,uShadowData:`array<vec4<f32>, 96>`}},gl:{header:`

    ShadowData getShadowData(int index) {
      int offset = index * 6;
      ShadowData sd;
      sd.lightSpaceMatrix = mat4(
        uShadowData[offset + 0],
        uShadowData[offset + 1],
        uShadowData[offset + 2],
        uShadowData[offset + 3]
      );
      sd.shadowParams = uShadowData[offset + 4];
      sd.cascadeSplits = uShadowData[offset + 5];
      return sd;
    }

    float sampleShadowLayer(int layer, mat4 lightSpaceMatrix, vec3 worldPos, vec3 normal, vec3 params, float NdotL) {
      vec3 biasedPos = worldPos + normal * (params.y * (1.0 - NdotL));
      vec4 lightSpacePos = lightSpaceMatrix * vec4(biasedPos, 1.0);
      vec3 projPos = lightSpacePos.xyz / lightSpacePos.w;

      vec2 uv = projPos.xy * 0.5 + 0.5;
      float depth = projPos.z * 0.5 + 0.5;

      vec3 uvd = vec3(uv, depth);
      if (any(notEqual(clamp(uvd, 0.0, 1.0), uvd))) {
        return 1.0;
      }

${function(e){let t=e.some(([e,t])=>e!==0||t!==0),n=([e,t])=>e===0&&t===0?`uv`:`uv + vec2(${V(e)}, ${V(t)}) * texelSize`,r=[`      float currentDepth = depth - params.x / lightSpacePos.w;`];if(t&&r.push(`      float texelSize = 1.0 / params.z;`),r.push(`      float fl = float(layer);`,``),e.length===1)r.push(`      return texture(uShadowMap, vec4(${n(e[0])}, fl, currentDepth));`);else{let t=e.map(e=>`        texture(uShadowMap, vec4(${n(e)}, fl, currentDepth))`).join(` +
`);r.push(`      float shadow =
${t};`,``,`      return shadow / ${V(e.length)};`)}return r.join(`
`)}(ct[e])}
    }

    float calculateShadow(
      Light light,
      vec3 worldPos,
      vec3 normal,
      float NdotL
    ) {
      int baseIndex = int(light.shadowDataIndex);

      if (baseIndex == -1) {
        return 1.0;
      }

      ShadowData base = getShadowData(baseIndex);
      int last = int(base.shadowParams.w) - 1;

      if (last < 1) {
        return sampleShadowLayer(baseIndex, base.lightSpaceMatrix, worldPos, normal, base.shadowParams.xyz, NdotL);
      }

      float viewDepth = -(uViewMatrix * vec4(worldPos, 1.0)).z;
      vec3 splits = base.cascadeSplits.xyz;

      vec3 crossed = step(splits, vec3(viewDepth));
      int cascadeIndex = int(min(dot(crossed, vec3(1.0)), float(last)));

      int idx = baseIndex + cascadeIndex;
      ShadowData sd = getShadowData(idx);
      float shadow = sampleShadowLayer(idx, sd.lightSpaceMatrix, worldPos, normal, sd.shadowParams.xyz, NdotL);

${(t=tr[e])===0?`      return shadow;`:`      if (cascadeIndex == last) {
        return shadow;
      }

      vec3 hot = vec3(float(cascadeIndex == 0), float(cascadeIndex == 1), float(cascadeIndex == 2));
      float splitFar = dot(splits, hot);
      float splitNear = dot(splits, vec3(hot.y, hot.z, 0.0));

      float band = max((splitFar - splitNear) * ${V(t)}, 1e-4);
      float blend = clamp((viewDepth - splitFar + band) / band, 0.0, 1.0);

      if (blend <= 0.0) {
        return shadow;
      }

      ShadowData nd = getShadowData(idx + 1);
      float next = sampleShadowLayer(idx + 1, nd.lightSpaceMatrix, worldPos, normal, nd.shadowParams.xyz, NdotL);

      return mix(shadow, next, blend);`}
    }
  `}}}var ec={hard:H(`hard`),pcf:H(`pcf`),"pcf-high":H(`pcf-high`)},tc={float32:`float`,float32x2:`vec2`,float32x3:`vec3`,float32x4:`vec4`,sint32:`int`,sint32x2:`ivec2`,sint32x3:`ivec3`,sint32x4:`ivec4`,uint32:`uint`,uint32x2:`uvec2`,uint32x3:`uvec3`,uint32x4:`uvec4`,float16x2:`vec2`,float16x4:`vec4`,unorm8x2:`vec2`,unorm8x4:`vec4`,snorm8x2:`vec2`,snorm8x4:`vec4`,uint8x2:`uvec2`,uint8x4:`uvec4`,sint8x2:`ivec2`,sint8x4:`ivec4`,unorm16x2:`vec2`,unorm16x4:`vec4`,snorm16x2:`vec2`,snorm16x4:`vec4`,uint16x2:`uvec2`,uint16x4:`uvec4`,sint16x2:`ivec2`,sint16x4:`ivec4`};function nc(e){return tc[e]||(l(`[compileAttributesGlsl] Unknown vertex format: "${e}"`),`vec4`)}function rc(e,t,n){l(`[compileAttributesGlsl] Attribute "${e}" redefined with different format: "${n}" → "${t}". Keeping original.`)}function ic(e,t={}){let{useLocations:n=!0}=t,r=new Map;for(let t of e)if(t.attributes)for(let[e,n]of Object.entries(t.attributes))r.has(e)?r.get(e)!==n&&rc(e,n,r.get(e)):r.set(e,n);let i=[],a=0;for(let[e,t]of r){let r=nc(t);n?i.push(`layout(location = ${a++}) in ${r} ${e};`):i.push(`in ${r} ${e};`)}return i.join(`
`)}var ac={collectData(e){if(e.stage===`vertex`){let t=e.data.glsl??={};t.attributes??=ic(e.bits,{useLocations:e.glslOptions?.useLocations})}},injectCode(e){return e.stage===`vertex`?{header:e.data.glsl.attributes}:{}}},U={f32:`float`,i32:`int`,u32:`uint`,"vec2<f32>":`vec2`,"vec3<f32>":`vec3`,"vec4<f32>":`vec4`,"vec2<i32>":`ivec2`,"vec3<i32>":`ivec3`,"vec4<i32>":`ivec4`,"vec2<u32>":`uvec2`,"vec3<u32>":`uvec3`,"vec4<u32>":`uvec4`},P={...U,bool:`bool`,"mat2x2<f32>":`mat2`,"mat3x3<f32>":`mat3`,"mat4x4<f32>":`mat4`,"mat2x3<f32>":`mat2x3`,"mat2x4<f32>":`mat2x4`,"mat3x2<f32>":`mat3x2`,"mat3x4<f32>":`mat3x4`,"mat4x2<f32>":`mat4x2`,"mat4x3<f32>":`mat4x3`,"texture_2d<f32>":`sampler2D`,"texture_2d<u32>":`usampler2D`,"texture_2d<i32>":`isampler2D`,"texture_2d_array<f32>":`sampler2DArray`,"texture_3d<f32>":`sampler3D`,"texture_cube<f32>":`samplerCube`,texture_depth_2d:`sampler2DShadow`,texture_depth_2d_array:`sampler2DArrayShadow`,texture_depth_cube:`samplerCubeShadow`,texture_depth_cube_array:`samplerCubeArrayShadow`,sampler:``,sampler_comparison:``};function oc(e){let t=e.match(/^array<(.+),\s*(\d+)>$/);return t?{baseType:t[1],size:t[2]}:null}function sc(e){let t=oc(e);if(t){let e=P[t.baseType]??t.baseType;return e?{glslType:e,arraySize:t.size}:null}let n=P[e];return n===void 0?e:n||null}var cc=new Set([`sampler2D`,`usampler2D`,`isampler2D`,`sampler2DArray`,`sampler3D`,`samplerCube`,`sampler2DShadow`,`sampler2DArrayShadow`,`samplerCubeShadow`,`samplerCubeArrayShadow`]);function lc(e){return`u${ut(e)}`}function G(e,t){return`${e}_${t}`}function uc(e){let t=P[e];return t===void 0?e:t||e}function dc(e,t,n){l(`[collectBindingsGlsl] Binding "${e}" redefined with different type: "${n}" → "${t}". Keeping original.`)}function el(e,t,n){if(!function(e){let t=oc(e),n=t?t.baseType:e;return/^mat[234]x2</.test(n)?!t&&n===`mat2x2<f32>`:!t||n.startsWith(`vec4`)||n.startsWith(`mat`)}(n))throw Error(`[emitBindingsGlsl] Field "${t}" of uniform block "${e}" is "${n}", which std140 lays out differently from WGSL. A buffer-backed block takes scalars, vectors, mat2x2<f32>, matrices of vec3 or vec4 columns, and arrays of 16-byte elements.`);if(n===`mat2x2<f32>`)return[`  vec2 ${G(t,0)};`,`  vec2 ${G(t,1)};`];let r=sc(n);return[`  ${K(t,typeof r==`object`?r:{glslType:r})};`]}function K(e,t){return t.arraySize?`${t.glslType} ${e}[${t.arraySize}]`:`${t.glslType} ${e}`}var tl={collectData(e){let t=e.data.glsl??={};t.bindingGroups===void 0&&(t.bindingGroups=function(e,t){let n=oe(t),r=Object.create(null);for(let{name:e}of n)r[e]={uniformGroups:Object.create(null),resources:Object.create(null),uniformBuffers:Object.create(null)};let i=Object.create(null);for(let t of e)if(t.structs)for(let[e,n]of Object.entries(t.structs))e in i||(i[e]=n);for(let t of e)if(t.bindings)for(let[e,n]of Object.entries(t.bindings)){if(!n)continue;let a=ut(e),o=e in r;for(let{name:s,spec:c,uniformGroup:u}of st(n,e)){let n=x(c);if(C(n))continue;if(w(n)){if(!o)continue;let a=te(n);if(!a){l(`[collectBindingsGlsl] Bit "${t.name}" binding "${s}" has invalid uniform buffer type: "${n}". Expected format: uniform<StructName>`);continue}let c=r[e].uniformBuffers;s in c?c[s]!==a&&dc(s,a,c[s]):(c[s]=a,i[a]??={});continue}let d=sc(n);if(!d)continue;let f=typeof d==`object`,p=f?d.glslType:d,m=f?d.arraySize:void 0;if(cc.has(p)){if(o){let t=r[e].resources;s in t?t[s]!==p&&dc(s,p,t[s]):t[s]=p}}else{let t=o?u:e;if(o){let n=r[e].uniformGroups[t]??=Object.create(null);s in n||(n[s]={glslType:p,arraySize:m})}if(t!==e)continue;a in i||(i[a]={});let c=i[a];c[s]&&c[s]!==n?dc(s,n,c[s]):c[s]=n}}}return{groups:n,bindGroups:r,structs:i}}(e.bits,e.template),e.data.structs=t.bindingGroups.structs)},injectCode(e){let t=e.data.glsl;return t.bindings??=function(e,t){let{groups:n,bindGroups:r}=e;for(let e in r){let{uniformBuffers:n}=r[e];for(let e in n){let r=n[e];if(Object.keys(t[r]??{}).length===0)throw Error(`[emitBindingsGlsl] Binding "${e}" is "uniform<${r}>", but no bit declares fields for a "${r}" struct.`)}}let i=[];for(let e in t){let n=e.charAt(0).toLowerCase()+e.slice(1);if(r[n]?.uniformGroups[n])continue;let a=t[e];i.push(`struct ${e} {`);for(let[e,t]of Object.entries(a))i.push(`  ${uc(t)} ${e};`);i.push(`};`)}for(let{name:e,ubo:a}of n){let n=r[e],o=n.uniformGroups[e];if(o&&a){i.push(`layout(std140) uniform ${e} {`);for(let e in o)i.push(`  ${K(e,o[e])};`);i.push(`};`)}else if(o)for(let e in o)i.push(`uniform ${K(e,o[e])};`);for(let e in n.resources)i.push(`uniform ${n.resources[e]} ${e};`);for(let e in n.uniformBuffers){let r=t[n.uniformBuffers[e]];i.push(`layout(std140) uniform ${e} {`);for(let t in r)i.push(...el(e,t,r[t]));i.push(`} ${lc(e)};`)}for(let t in n.uniformGroups){if(t===e)continue;let r=n.uniformGroups[t];for(let e in r)i.push(`uniform ${K(e,r[e])};`)}}return i.join(`
`)}(t.bindingGroups,e.data.structs),{header:t.bindings}}},nl=`{{writeOutputs}}`;function rl(e){return`frag${e[0].toUpperCase()}${e.slice(1)}`}var il={collectData(e){e.templateString.includes(nl)&&(e.data.outputs=it(e.bits))},injectCode(e){let t=e.data.outputs;if(!t)return{};let n=e.outputLocations,r=[],i=[];for(let e in t)r.push(`${U[t[e]]}(0)`);for(let e=0;e<n.length;e++)t[n[e]]&&i.push(`${rl(n[e])} = outputs.${n[e]};`);return{header:function(e,t){let n=[`struct Outputs {`];for(let t in e)n.push(`  ${U[e[t]]} ${t};`);n.push(`};`,``);for(let r=0;r<t.length;r++)e[t[r]]&&n.push(`layout(location = ${r}) out ${U[e[t[r]]]} ${rl(t[r])};`);return n.join(`
`)}(t,n),declareOutputs:`Outputs outputs = Outputs(${r.join(`, `)});`,writeOutputs:i.join(`
`)}}},al={collectData(e){e.data.groupMap||(e.data.groupMap=function(e,t){let n=Object.create(null),r=oe(t);for(let{name:e}of r)n[e]={resources:Object.create(null),storages:Object.create(null),uniformBuffers:Object.create(null),uniformGroups:Object.create(null)};for(let t of e)if(t.bindings)for(let[e,r]of Object.entries(t.bindings)){let t=n[e];if(t)for(let{name:n,spec:i,uniformGroup:a}of st(r,e)){let e=x(i);ot.has(e)?t.resources[n]=!0:C(e)?t.storages[n]=!0:w(e)?t.uniformBuffers[n]=!0:t.uniformGroups[a]=!0}}let i={};return r.forEach(({name:e},t)=>{let r=n[e],a={},o=0;r.uniformGroups[e]&&(a[o++]=e);for(let e in r.resources)a[o++]=e;for(let e in r.storages)a[o++]=e;for(let e in r.uniformBuffers)a[o++]=e;for(let t in r.uniformGroups)t!==e&&(a[o++]=t);i[t]=a}),i}(e.bits,e.template))}},ol={collectData(e){e.data.headers||(e.data.headers=e.bits.map(e=>e.gl?.header).filter(e=>!!(e&&/\S/.test(e))))},injectCode(e){return{header:e.data.headers.join(`
`)}}},sl=new Set([`position`,`frontFacing`,`sampleIndex`,`sampleMask`]);function cl(e){return e===`i32`||e===`u32`||e.includes(`<i32>`)||e.includes(`<u32>`)}function ll(e){return U[e]||(l(`[compileInterStageGlsl] Unknown inter-stage type: "${e}"`),`vec4`)}function ul(e,t,n){l(`[compileInterStageGlsl] Inter-stage variable "${e}" redefined with different type: "${n}" → "${t}". Keeping original.`)}function dl(e,t={}){let{useLocations:n=!0}=t,r=new Map;for(let t of e)if(t.interStage)for(let[e,n]of Object.entries(t.interStage))sl.has(e)||(r.has(e)?r.get(e)!==n&&ul(e,n,r.get(e)):r.set(e,n));let i=[],a=0;for(let[e,t]of r){let r=ll(t),o=cl(t)?`flat `:``;n?i.push(`layout(location = ${a++}) ${o}out ${r} ${e};`):i.push(`${o}out ${r} ${e};`)}let o=[];a=0;for(let[e,t]of r){let r=ll(t),i=cl(t)?`flat `:``;n?o.push(`layout(location = ${a++}) ${i}in ${r} ${e};`):o.push(`${i}in ${r} ${e};`)}return{vertex:i.join(`
`),fragment:o.join(`
`)}}var eu={collectData(e){let t=e.data.glsl??={};t.interStage??=dl(e.bits,{useLocations:e.glslOptions?.useLocations})},injectCode(e){let t=e.data.glsl.interStage;return{header:e.stage===`vertex`?t.vertex:t.fragment}}},tu={collectData(e){e.data.overrides=cr(e.bits)},injectCode(e){let t=e.glslOptions?.overrides??{};return{header:ai(e.data.overrides,t)}}},q=`#version 300 es`,nu=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp isampler2D;
precision highp sampler3D;
precision highp samplerCube;
precision highp sampler2DArray;
precision highp sampler2DShadow;
precision highp samplerCubeShadow;
precision highp sampler2DArrayShadow;`,ru={preCompile(e){let{templateString:t}=e;t.includes(q)?e.templateString=t.replace(q,`${q}
${nu}`):l(`[compileShader] ${e.stage===`vertex`?`Vertex`:`Fragment`} template has no '${q}' line - highp precision will not be declared.`)}},iu=/\{\{(.*?)\}\}/g,au={injectCode(e){if(!e.stage)return{};let t=ln(e.bits,`gl`,e.stage),n={};for(let[e,r]of Object.entries(t))n[e]=r.join(`
`);let r={};for(let[e,t]of Object.entries(n))r[e]=[t];return function(e,t,n){let r=ta(e),i=function(e){let t=new Set;for(let n of Object.values(e))for(let e of n)if(e)for(let n of e.matchAll(iu))t.add(n[1]);return t}(t);for(let[e,a]of Object.entries(t))a.some(e=>e&&/\S/.test(e))&&!r.has(e)&&!i.has(e)&&l(`[compileShader] ${n===`vertex`?`Vertex`:`Fragment`} generated code for slot {{${e}}} but template doesn't have it.`)}(e.templateString,r,e.stage),n}};function ou(e,t,n){t&&/\S/.test(t)&&!e.includes(`{{header}}`)&&l(`[compileShader] ${n===`vertex`?`Vertex`:`Fragment`} template missing {{header}} slot - bindings, attributes, and inter-stage variables will not be injected.`)}function J(e){let{bits:t,template:n,extraPlugins:r=[],inputs:i={},outputLocations:a=b,...o}=e,s=$(t),c=[ru,al,tu,tl,eu,il,ac,ol,au],l=[...r,...c],u={bits:s,template:n,templateString:n.gl.vertex,data:{},stage:`vertex`,glslOptions:o,inputs:i,outputLocations:a},d=ui(u,l);ou(n.gl.vertex,u.data.headers.join(``),`vertex`);let f={bits:s,template:n,templateString:n.gl.fragment,data:u.data,stage:`fragment`,glslOptions:o,inputs:i,outputLocations:a},p=ui(f,l);return ou(n.gl.fragment,f.data.headers.join(``),`fragment`),{vertex:d,fragment:p,structs:f.data.structs??{},groupMap:f.data.groupMap,bits:f.bits}}var su={injectCode(e){let t=e.data.structs?.Material;return t?{textureGetters:function(e){return F({name:`getMaterial`,struct:`Material`,fields:e,base:`int(index)`,load:e=>`texelFetch(uMaterialStorage, ${p(e)}, 0)`})}(t),storeAccess:`Material material = getMaterial(vMaterialIndex);`}:{}}},cu=lc(`material`),lu={injectCode(e){let t=e.data.structs?.Material;return t?{textureGetters:function(e){let t=[`Material getMaterial() {`,`  Material m;`];for(let n in e){let r=e[n]===`mat2x2<f32>`?`mat2(${cu}.${G(n,0)}, ${cu}.${G(n,1)})`:`${cu}.${n}`;t.push(`  m.${n} = ${r};`)}return t.push(`  return m;`,`}`),t.join(`
`)}(t),storeAccess:`Material material = getMaterial();`}:{}}},h={name:`globalGl`,structs:{Light:ti,ShadowData:et},bindings:{global:{uGlobalLightParams:`vec4<f32>`,uTime:`f32`,uFogColor:`vec3<f32>`,uDisplayExposure:`f32`,uFogParams:`vec3<f32>`,uExposure:`f32`,uHemisphereSky:`vec3<f32>`,uHemisphereGround:`vec3<f32>`,uHemisphereUp:`vec3<f32>`,uEnvironmentMaxMipLevel:`f32`,uLightData:`array<vec4<f32>, 128>`,uShadowData:`array<vec4<f32>, 96>`,uEnvironmentTexture:`texture_cube<f32>`,uBrdfLutTexture:`texture_2d<f32>`,uMaterialStorage:`texture_2d<u32>`,uShadowMap:`texture_depth_2d_array`,uOpaqueDepthTexture:`texture_2d<f32>`,uOpaqueColorTexture:`texture_2d<f32>`}},gl:{header:`
const float LIGHT_DIRECTIONAL = 0.0;
const float LIGHT_POINT = 1.0;
const float LIGHT_SPOT = 2.0;
`}};function X(e,t){let n=e._gpuData[t.uid];if(!n){let r=nr(e._lightDataList.data,e._shadowDataList.data,{uEnvironmentMaxMipLevel:{value:0,type:`f32`}}),i=new ne({global:r,uEnvironmentTexture:a.source,uBrdfLutTexture:M.EMPTY.source,uMaterialStorage:m.source,uShadowMap:ie.source,uOpaqueDepthTexture:M.EMPTY.source,uOpaqueColorTexture:M.EMPTY.source});n=new li(r,i,{opaqueColor:{group:i,slot:`uOpaqueColorTexture`},opaqueDepth:{group:i,slot:`uOpaqueDepthTexture`},shadowMap:{group:i,slot:`uShadowMap`}}),e._gpuData[t.uid]=n}return n}function uu(e,t,n,r){let[i,a]=n?[`, int layer`,`vec3(uv, float(layer))`]:[``,`uv`],o=[`vec4 ${e}Direct(vec2 uv${i}) {`,`  return textureLod(uMaterialTexture${t}, ${a}, 0.0);`,`}`,`vec4 ${e}Grad(vec2 uv${i}, vec2 ddx, vec2 ddy) {`,`  return textureGrad(uMaterialTexture${t}, ${a}, ddx, ddy);`,`}`];return r&&o.push(`vec4 ${e}(vec2 uv${i}) {`,`  return texture(uMaterialTexture${t}, ${a});`,`}`),o}function T(e){return{collectData(t){t.bits.some(e=>e.name.startsWith(`materialBindings:`))||t.bits.unshift(c(t.bits,e))},injectCode(e){let t=tt(e.bits),n=e.inputs.textureUvSets,r=new Set(e.bits.flatMap(e=>Object.keys(e.interStage??{}))),i=[],a=[],o=e.stage===`fragment`;for(let e=0;e<t.length;e++){let{name:s,type:c}=t[e];i.push(...uu(`sample${ut(s)}`,e,c===`texture_2d_array<f32>`,o));let l=n?.[e]===1?`vUV1`:`vUV`;o&&r.has(l)&&a.push(`vec2 ${s}UV = ${l};`)}return{textureGetters:i.join(`
`),material:a.join(`
  `)}}}}var du=new n({}),ed={direct:[ur,lu,T(`direct`)],merged:[ur,su,T(`merged`)]},td={name:`layout`,outputs:{color:`vec4<f32>`},interStage:{vNormal:`vec3<f32>`,vUV:`vec2<f32>`,vPosition:`vec3<f32>`,vMaterialIndex:`u32`}},nd={bindGroups:[{name:`global`,ubo:!0},`camera`,`pipe`,`batch`],gl:{vertex:`#version 300 es

{{header}}
{{textureGetters}}

void main() {
  vMaterialIndex = 0u;
  vec4 position = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 normal = vec3(0.0, 0.0, 1.0);
  vec3 tangent = vec3(0.0);
  vec2 uv = vec2(0.0);
  mat4 modelMatrix = mat4(1.0);

  {{fetch}}

  {{input}}

  {{storeAccess}}

  {{deform}}

  {{beforeTransform}}

  vec4 worldPosition = modelMatrix * position;
  mat3 modelMatrix3 = mat3(modelMatrix);
  vec3 normalScale = 1.0 / vec3(
    dot(modelMatrix3[0], modelMatrix3[0]),
    dot(modelMatrix3[1], modelMatrix3[1]),
    dot(modelMatrix3[2], modelMatrix3[2])
  );
  vec3 worldNormal = modelMatrix3 * (normal * normalScale);
  gl_Position = uViewProjectionMatrix * worldPosition;

  {{afterTransform}}

  {{end}}

  vPosition = worldPosition.xyz;
  vNormal = worldNormal;
  vUV = uv;
}`,fragment:`#version 300 es

{{header}}

{{textureGetters}}

void main() {
  {{declareOutputs}}
  vec3 normal = normalize(vNormal);
  vec3 albedo = vec3(1.0);
  vec3 finalColor;
  float alpha = 1.0;

  {{storeAccess}}

  {{material}}

  finalColor = albedo;

  {{lighting}}

  finalColor *= inputExposure(uExposure, uDisplayExposure);

  {{end}}

  outputs.color = vec4(finalColor * alpha, alpha);

  {{writeOutputs}}
}`}},rd=class{static extension={type:[D.WebGLSystem],name:`material3d`};_destroyed=!1;_renderer;_shaderCache=new Map;_materialStoreBuffer=null;constructor(e){this._renderer=e}get materialStoreBuffer(){return this._materialStoreBuffer??=new sn({alignment:this._renderer.limits.minUniformBufferOffsetAlignment,rendererType:this._renderer.type})}compileViewShader(e,t){let n=J({bits:[h,W,...e],template:t,useLocations:!1});return u(n.bits,t),N.from({gl:n,groups:{},groupMap:n.groupMap})}compilePassShader(e,t,n,r,i={}){let{inputs:a,form:o=`direct`,bind:s=!0,plugins:c,instanceLayout:l,materialRowBitGl:u}=i,d=this._buildPassDescriptor(e,t,n,u,a);if(c||(ir(r),ir(d.bitsGl)),s){let t=this.materialStoreBuffer;t.register(e),t.update()}let f=this.compileShader(r,d,e,c,l,o);return s&&f.bindsMaterial&&(f.shader.groups[3]=o===`merged`?e._getMergedBindGroup():e._getBindGroup()),f}bindMaterial(e,t){e.groups[3]&&(t._refreshTextureBindings(),e.groups[3]=t._getBindGroup())}compileIsolatedShader(e,t,n){let r=J({bits:e,template:t,useLocations:!1});return N.from({gl:r,groups:n,groupMap:r.groupMap})}compileShader(e,t,n,r=[],i,a=`direct`){let o=[...e],s=``;for(let t=0;t<e.length;t++)at(e[t]),s+=`${e[t].name}|`;(t.includeGlobal??!0)&&(o.push(h),s+=`${h.name}|`),(t.includeCamera??!0)&&(o.push(W),s+=`${W.name}|`);let c=t.bitsGl,l=n._materialLayoutBit,d=Z(c),f=d>=0,p=!1;for(let e=0;e<c.length;e++)e===d&&o.push(l),o.push(c[e]),p||=c[e].interStage?.vUV1!==void 0;s+=t.keyGl,i&&na(o)&&(s+=`|inst:${i.key}`);let m=f&&p?n._textureUvSets:void 0;m&&(s+=`|uvSets:${m.join(``)}`),f&&(s+=`|${l.name}|${a}`);let Y=this._shaderCache.get(s);if(!Y){let e=J({bits:o,template:t.template,extraPlugins:[...f?ed[a]:[],...r],inputs:{instanceLayout:i,textureUvSets:m},useLocations:!1,overrides:t.overrides,outputLocations:t.outputLocations});if(u(e.bits,t.template),f){let t=nt(e.bits);O(t,n),rt(t,n)}Y={shader:N.from({gl:{...e,name:s},groups:{},overrides:t.overrides,groupMap:e.groupMap}),bindsMaterial:f},this._shaderCache.set(s,Y)}return Y}_buildPassDescriptor(e,t,n,r,i){let a=e._passes[t.bit]?.shaderDescriptor||t.descriptor?.shaderDescriptor;if(a?.template)return a;if(a&&!t.level)throw Error(`[MaterialSystemGl] The '${t.name}' pass draws ${e.constructor.name} with a shader that has no template. Give the pass a \`level\`, such as 'shape', to draw it with the material's own bits, or give the shader a template of its own.`);let o=e.fog?n._fogBit:null,s=n._toneMappingBit,c=!!i?.color&&e.vertexColors,l=dn(e,s,!!o||c),u=e.getPrimaryDescriptor(n),d=r?[h,td,r,l]:[h,td,l],f=d.length;i?.normal&&d.push(ra);let p=e._textureUvSets;i?.uv&&d.push(un(i.uv)),i?.uv1&&p.includes(1)&&d.push(ea(i.uv1)),e.doubleSided&&d.push(er),e.flatShading&&d.push(re);let m=e.textures.normal,Z=!!i?.tangent,_=!!i?.uv||!!i?.uv1&&p[e._slotByName.normal]===1;m&&m!==Y&&_&&d.push(Z?lt:cn),c&&d.push(ce);let v=e.lit;i?.billboardBit&&d.push(i.billboardBit);let y=i?.shapeBits;if(y)for(let e=0;e<y.length;e++)d.push(y[e]);for(let e=0;e<u.bitsGl.length;e++){let t=u.bitsGl[e];d.push(Z?j(t):t)}e.alphaMode===`opaque`&&d.push(dt),o&&d.push(o),l!==en&&s&&d.push(e._skipsToneCurve?de:s),v&&d.push(i?.receiveShadow!==!1&&n._hasShadows?ec[n.shadowFilter]:an,k(s!==null));let b=t.level,x=b!==void 0&&b!==`color`,S=x?void 0:u.template,C=ue(d,t,!!S),w=u.overrides;if(x){let e=f;for(let t=f;t<d.length;t++)ni(d[t],b)&&(d[e++]=d[t]);d.length=e}if(a)for(let e=0;e<a.bitsGl.length;e++)d.push(a.bitsGl[e]);let g=e._passes[t.bit]?.extraBits;if(g)for(let e=0;e<g.length;e++)d.push(g[e]);return du.update({bitsGl:d,template:S??nd,overrides:{...x&&w?lr(w,d):w,...a?.overrides},outputLocations:C,includeGlobal:!1})}destroy(){if(!this._destroyed){this._destroyed=!0;for(let{shader:e}of this._shaderCache.values())e.destroy();this._shaderCache=null,this._materialStoreBuffer?.destroy(),this._materialStoreBuffer=null}}},id=class extends rn{constructor(e){let t=s();t.depthTest=!0,t.culling=!0,t.clockwiseFrontFace=!0,t.blend=!1,super({renderer:e.renderer,name:`shadow`,description:`Renders shadow-casting scene geometry into each light shadow map.`,bit:v.SHADOW,shadowMapHandle:e.shadowMapHandle,level:`cutout`,descriptor:{state:t,shaderDescriptor:{bitsGl:[on]}}})}_applyZRangeFix=!1;render(e){let{view3d:t,lights:n}=e;this._bindShadowSource(t,this.renderTarget.depthStencilTexture);let r=this.pipe.renderer,i=t._pipesByMode[this._drawOptions.mode],a=this._drawOptions;r.colorMask.setMask(0);for(let t of n){if(!g(t))continue;let n=A(t);for(let o=0;o<n;o++){let n=this._cascadeSlot(t,o);if(n.needsRender){r.renderTarget.bind({target:this.renderTarget,clear:!0,layer:t._shadowDataIndex+o}),a.passUid=n.uid,a.cameraData=n.cameraData,a.cullFrustum=n.cameraData.frustum;for(let t=0;t<i.length;t++)i[t].draw(a,e)}}this._completeShadowUpdate(t)}r.colorMask.setMask(15),e.activeTarget=null}},ad=0xcccccc,od=new e,Q=new S,E={x:0,y:0},sd=class{static extension={type:[D.WebGLPipes],name:`view3d`};renderer;_viewport=new S;_managedViews;_destroyed=!1;_colorOutputDraw=null;constructor(e){this.renderer=e,this._managedViews=new sr(e)}createShadowPass(e){return new id({renderer:this.renderer,shadowMapHandle:e.shadowMapHandle})}setViewport(e){this.renderer.gl.viewport(e.x,e.y,e.width,e.height)}_depthClearState=null;clearDepth(e){if(!this._depthClearState){let e=new y;e.depthMask=!0,e.depthTest=!1,e.culling=!1,e.blend=!1,this._depthClearState=e}let t=this.renderer.gl,n=e.activeViewport;this.renderer.state.set(this._depthClearState),t.enable(t.SCISSOR_TEST),t.scissor(n.x,n.y,n.width,n.height),this.renderer.renderTarget.clear(this.renderer.renderTarget.renderTarget,_.DEPTH),t.disable(t.SCISSOR_TEST)}copyColor(e,t,n){let{target:r,viewport:i}=e;if(!r.colorTexture)return;let a=t.frame,o=t.source.resolution;E.x=Math.round(a.x*o),E.y=Math.round(a.y*o),this.renderer.renderTarget.copyToTexture(r,t,Q.copyFrom(i),Q,E),n.activeTarget=null}outputColor(e,t,n,r){let{target:i}=e;if(!i.colorTexture)return;let a=this.renderer.renderTarget;(this._colorOutputDraw??=new oi(this.renderer)).draw(this,e,t,r),a.finishRenderPass(),n.activeTarget=null}generateMips(e,t){let n=t.view3d._graph.getTexture(e,t).source;this.renderer.renderTarget.bind({target:t.defaultTarget,clear:_.NONE}),t.activeTarget=null,n.updateMipmaps()}resolveColor(){this.renderer.renderTarget.finishRenderPass()}copyDepth(e,t,n){let{target:r,viewport:i}=e;r.depthStencilTexture&&(E.x=0,E.y=0,this.renderer.renderTarget.copyDepthTexture(r,t,Q.copyFrom(i),Q,E),n.activeTarget=null)}validateRenderable(){return!1}addRenderable(e,t){this.renderer.renderPipes.batch.break(t),t.add(e)}updateRenderable(){}execute(e){if(!e.isRenderable)return;let t=X(e,this.renderer),n=this.renderer.renderTarget.renderTarget;e._ensureInitialized(this.renderer,t,n.colorTexture.source.resolution),this._managedViews.track(e);let r=e.environment;r&&t.globalBindGroup.setResource(this.renderer.environment3d.getBrdfLut().source,`uBrdfLutTexture`);let i=this.renderer.environment3d.getPrefilteredEnvironment(r);t.globalBindGroup.setResource(i,`uEnvironmentTexture`),t.globalUniformGroup.uniforms.uEnvironmentMaxMipLevel=i.mipLevelCount-1;let a={view3d:e,lights:e.lights,defaultTarget:n,defaultFrontFaceInverted:!1,activeTarget:null,needsDepthClear:!0,viewport:this._viewport,activeViewport:this._viewport,globalBindGroup:t.globalBindGroup,renderer:this.renderer};if(!ri(e,a))return;let o=e._pipes;for(let e=0;e<o.length;e++)o[e].update?.(a);let s=this.renderer.material3d._materialStoreBuffer;s&&(s.update(),t.lastMaterialStoreBufferVersion!==s.bufferVersion&&(t.lastMaterialStoreBufferVersion=s.bufferVersion,e._invalidateDrawCaches()),t.globalBindGroup.setResource(s.texture.source,`uMaterialStorage`)),this.prepareView(a),e._graph.run(a)}destroy(){this._destroyed||(this._destroyed=!0,this._managedViews.destroy(),this._colorOutputDraw?.destroy(),this._colorOutputDraw=null,this._depthClearState=null)}prepareView(e){let{view3d:t,lights:n}=e;nn(t,n,X(t,this.renderer)),this._updateGlobalUniforms(t)}_updateGlobalUniforms(e){let{fog:t}=e,n=X(e,this.renderer),r=n.globalUniformGroup.uniforms;if(r.uTime=performance.now()/1e3,r.uExposure=e.exposure,r.uDisplayExposure=e.exposure**(1/2.2),t){od.setValue(t.color??ad),i(r.uFogColor,0,od,e.exposure);let n=r.uFogParams;n[0]=t.near||0,n[1]=t.far||99999999,n[2]=t.density||0}n.globalUniformGroup.update()}};t.add(r,ds,rd,sd);export{is as GL_STATE_KEY_RANGE,rd as MaterialSystemGl,es as Mesh3DBatcherGl,ls as MeshAdaptorGl,ds as MeshSystemGl,id as ShadowRenderPassGl,sd as View3DPipeGl,P as WGSL_TO_GLSL_BINDING_TYPE,U as WGSL_TO_GLSL_TYPE,J as compileGlslSource,co as createMeshPipeBindGroupGl,T as createTexturesPluginGl,F as generateGlslStructAccessor,X as getGlobalGlData,h as globalBitGl,ac as glslAttributesPlugin,tl as glslBindingsPlugin,il as glslFragmentOutputsPlugin,al as glslGroupMapPlugin,ol as glslHeadersPlugin,eu as glslInterStagePlugin,tu as glslOverridesPlugin,ru as glslPrecisionPlugin,au as glslStageSlotsPlugin,ca as instanceAccessPluginGl,G as mat2ColumnMember,L as materialRowBitGl,su as materialTextureAccessPluginGl,lu as materialUniformAccessPluginGl,B as meshPipePluginsGl,no as meshPipeVertexBitGl,z as meshShaderBitsGl,io as morphTargetBitGl,ao as morphTargetNormalBitGl,cs as packGlBatchKey,ec as shadowBitsGl,oo as skinningBitGl,lc as uniformBlockInstanceName};