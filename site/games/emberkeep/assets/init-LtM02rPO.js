import{$n as x,A as te,B,Cn as nr,Ct as i,Et as a,G as o,H as s,I as c,J as l,K as u,N as d,O as f,P as p,Q as m,Sn as O,St as g,X,Xn as v,Y,Z,Zn as e,_t as S,at as C,bt as w,dt as T,et as E,gt as D,h,hn as k,i as ee,l as A,lr as j,lt as M,mr as t,nt,ot,p as ie,pr as ae,pt as oe,rt,s as ce,st,t as ue,tr,tt,ut,vn as ne,vt as n,xt as se,yn as P,yt as it}from"./index-CQgKqOBS.js";import{B as at,C as re,D as le,E as ct,F as lt,G as et,H as dt,I as en,J as tn,K as nn,L as rn,O as an,Q as on,R as sn,S as cn,T as ln,U as un,V as dn,W,X as er,Y as de,Z as r,_ as rr,a as ir,b as ar,c as or,d as sr,f as cr,g as lr,h as ur,i as dr,j as ei,l as ti,n as ni,o as ri,p as ii,q as ai,r as oi,s as si,t as ci,u as li,v as ui,w as di,x as ea,y as ta,z as na}from"./View3DGlobalData-Et7m92mD.js";var ra=1,ia=0xffffffff,aa=class{data;_source;_texture;_capacity=0;constructor(e=256){this.ensureCapacity(e)}get texture(){return this._texture}get capacity(){return this._capacity}ensureCapacity(e){if(e<=this._capacity)return;let t=Math.max(256,this._capacity);for(;t<e;)t*=2;this._capacity=t;let n=Math.min(t,c),r=Math.ceil(t/n);this.data=new Uint32Array(n*r*ra).fill(ia),this._source?(this._source.resource=this.data,(this._source.width!==n||this._source.height!==r)&&this._source.resize(n,r)):(this._source=new tr({resource:this.data,width:n,height:r,format:`r32uint`,scaleMode:`nearest`,alphaMode:`no-premultiply-alpha`,label:`InstanceIndex`}),this._texture=new x({source:this._source}))}upload(e,t){e<t&&s(this._source,e,t)}unload(){this._source?.unload()}destroy(){this._texture&&(this._texture.destroy(!0),this._texture=null,this._source=null,this.data=null)}};function oa(e,t){if(e.type===`mat2x2<f32>`)return`mat2(uintBitsToFloat(${t}.xy), uintBitsToFloat(${t}.zw))`;let n=`${t}${e.swizzle}`;return e.scalar===`u32`?n:e.scalar===`i32`?`${e.type===`vec4<i32>`?`ivec4`:`int`}(${n})`:`uintBitsToFloat(${n})`}function I(e){let t=[];t.push(`${e.struct} ${e.name}(uint index) {`),t.push(`  int base = ${e.base};`),t.push(`  ${e.struct} m;`);for(let[n,r]of ur(e.fields,e.read)){t.push(`  uvec4 t${n} = ${e.load(`base + ${n}`)};`);for(let e of r)t.push(`  m.${e.name} = ${oa(e,`t${n}`)};`)}return t.push(`  return m;`),t.push(`}`),t.join(`
`)}var sa={collectData(e){if(!ta(e.bits))return;let t=ar(e.bits,`gl`,e.inputs.instanceLayout,e.template);e.bits=[...e.bits,function(e){let{layout:t,loaded:n,varyings:r}=e,i={},a=[`Instance instance = getInstance(renderInstance.x);`],o=[`Instance instance;`];for(let e of r){let n=t.struct[e],r=ui(e),s=n===`vec4<f32>`?`floatBitsToUint(instance.${e})`:n===`vec4<i32>`?`uvec4(instance.${e})`:`instance.${e}`,c=n===`vec4<f32>`?`uintBitsToFloat(${r})`:n===`vec4<i32>`?`ivec4(${r})`:r;i[r]=`vec4<u32>`,a.push(`${r} = ${s};`),o.push(`instance.${e} = ${c};`)}return{name:`instanceAccess:${t.key}`,interStage:i,bindings:{pipe:{uInstanceStoreTexture:`texture_2d<u32>`}},gl:{vertex:{header:I({name:`getInstance`,struct:`Instance`,fields:t.struct,read:n,base:`int(index) * ${t.stride/4}`,load:e=>`texelFetch(uInstanceStoreTexture, ${B(e)}, 0)`}),storeAccess:a.join(`
  `)},fragment:r.length?{storeAccess:o.join(`
  `)}:void 0}}}(t)]}},ca=[`x`,`y`,`z`,`w`],L=e=>({texel:e>>2,component:ca[e&3]}),la=L(16),ua=L(18),da=L(20),eo=L(17),to={name:`meshPipeVertexGl`,gl:{vertex:{header:`
      uniform int uInstanceBase;

      uvec4 fetchStoreTexel(int texel) {
        return texelFetch(uMeshStoreTexture, ${B(`texel`)}, 0);
      }
      `,input:`
      int instanceSlot = uInstanceBase + gl_InstanceID;
      uvec4 renderInstance = texelFetch(uRenderInstanceTexture, ${B(`instanceSlot`)}, 0);

      int storeTexel = int(renderInstance.x) * 6;

      modelMatrix = uBatchWorldMatrix * mat4(
        uintBitsToFloat(fetchStoreTexel(storeTexel)),
        uintBitsToFloat(fetchStoreTexel(storeTexel + 1)),
        uintBitsToFloat(fetchStoreTexel(storeTexel + 2)),
        uintBitsToFloat(fetchStoreTexel(storeTexel + 3)));

      uvec4 indexLanes = fetchStoreTexel(storeTexel + ${la.texel});
      float bonePitIndex = float(indexLanes.${la.component});
      vec2 morphData = vec2(
        float(fetchStoreTexel(storeTexel + ${da.texel}).${da.component}),
        float(int(indexLanes.${ua.component})));
      `}}},R={name:`materialRowGl`,gl:{vertex:{input:`vMaterialIndex = indexLanes.${eo.component};`}}};function no(e){let t=e?` * 2`:``;return{name:e?`morphTargetNormalGl`:`morphTargetGl`,bindings:{pipe:{uMorphTexture:`texture_2d<f32>`,uGeometryTexture:`texture_2d<u32>`}},gl:{vertex:{header:`
        vec4 fetchMorphTexel(int texel) {
          return texelFetch(uMorphTexture, ${B(`texel`)}, 0);
        }

        float fetchMorphWeight(int index) {
          return fetchMorphTexel(index >> 2)[index & 3];
        }

        uvec4 fetchGeometryMorphFacts(int geometryIndex) {
          int texel = geometryIndex * 2 + 1;
          return texelFetch(uGeometryTexture, ${B(`texel`)}, 0);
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
      `}}}}var ro=no(!1),io=no(!0),ao={name:`skinningGl`,attributes:{aJoints:`uint8x4`,aWeights:`float32x4`},bindings:{pipe:{uBonePitTexture:`texture_2d<f32>`}},gl:{vertex:{header:`
        void getBoneRows(uint jointIndex, uint bonePitIndex, out vec4 r0, out vec4 r1, out vec4 r2) {
          int baseTexel = int(bonePitIndex + jointIndex) * 3;

          r0 = texelFetch(uBonePitTexture, ${B(`baseTexel`)}, 0);
          r1 = texelFetch(uBonePitTexture, ${B(`baseTexel + 1`)}, 0);
          r2 = texelFetch(uBonePitTexture, ${B(`baseTexel + 2`)}, 0);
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
      `}}},z=[],oo={name:`meshPipeGl`,bindings:{pipe:{uMeshStoreTexture:`texture_2d<u32>`,uRenderInstanceTexture:`texture_2d<u32>`,uBonePitTexture:`texture_2d<f32>`,uMorphTexture:`texture_2d<f32>`,uGeometryTexture:`texture_2d<u32>`,batchTransform:{uBatchWorldMatrix:`mat4x4<f32>`}}}};function N(e){let t=e.geometry;return z.length=0,z.push(oo,to,en(t.attributes.aPosition.format)),e._morph&&z.push(t.hasMorphNormals?io:ro),e.skeleton&&z.push(ao),z}var so=[sa];function co(e){return new O({uMeshStoreTexture:Y.source,uRenderInstanceTexture:Y.source,uBonePitTexture:x.EMPTY.source,uMorphTexture:x.EMPTY.source,uGeometryTexture:Y.source,batchTransform:e.batchTransform,uInstanceStoreTexture:Y.source})}var lo={atlas:null,indexCount:void 0,firstIndex:void 0},uo=new Float32Array(24),es=class{batchTransform=new nr({uBatchWorldMatrix:{value:new a,type:`mat4x4<f32>`}},{isStatic:!0,ubo:!1});_materialSystem;constructor(e){this._materialSystem=e}build(e){let{renderables:t,list:n,globalBindGroup:r,passBit:i,batch:a,view3d:o}=e,{commandList:s,drawData:c}=n,l=t.count;if(l===0)return 0;s.clear(),this._ensureCapacity(n,l);let u=t.indices,d=t.items,f=n.glData.indexStaging,p=d[u[0]],m=p._passCache[i],O=p.geometry._geometryAtlasAllocation||lo,g=m.batchKey,X=O.atlas?O.atlas.geometry:p.geometry,v=m.shader,Y=ee(g,m.state),Z=m.topology,x=p.material,S=m.bindsMaterial,C=0,w=0,T=0,E=x,D=!1;S&&s.captureMaterialTextures(x),f[0]=p._storeIndex;for(let e=1;e<l;e++){p=d[u[e]],m=p._passCache[i],f[e]=p._storeIndex;let t=m.batchKey,n=p.material,l=t!==g;if(!l&&(!S||n===x))continue;let h=!l&&x._textureSetId===n._textureSetId;if(h){if(D){x=n;continue}if(s.count-T+2>16){s.count=T,C=w,D=!0;let e=d[u[w]];v=e._passCache[i].mergedShader??=this._materialSystem.compilePassShader(e.material,o.passByBit[i],o,N(e),{inputs:ue(e),form:`merged`,bind:!1,plugins:so,instanceLayout:a.instanceStoreBuffer?.layout,materialRowBitGl:R}).shader,x=n;continue}}let k=s.next();k.geometry=X,k.shader=v,k.globalBindGroup=r,k.batchBindGroup=S?D?E._getMergedBindGroup():x._getBindGroup():void 0,k.state=Y,k.topology=Z,k.batchKey=g,k.textureSetId=S?E._textureSetId:0,k.merged=S&&D,s.captureGeometry(X);let A=(s.count-1)*5,j=c.ensureCapacity(s.count);j[A]=O.indexCount??(X.indexCount||X.indexBuffer.data.length),j[A+1]=e-C,j[A+2]=O.firstIndex||0,j[A+3]=0,j[A+4]=C,C=e;let M=n!==x;x=n,h||(l&&(O=p.geometry._geometryAtlasAllocation||lo,g=t,X=O.atlas?O.atlas.geometry:p.geometry,Y=ee(t,m.state),Z=m.topology,S=m.bindsMaterial),v=m.shader,w=e,T=s.count,E=n,D=!1),S&&(M||l)&&(h?s.refreshMaterialBindings(n):s.captureMaterialTextures(n))}{let e=s.next();e.geometry=X,e.shader=v,e.globalBindGroup=r,e.batchBindGroup=S?D?E._getMergedBindGroup():x._getBindGroup():void 0,e.state=Y,e.topology=Z,e.batchKey=g,e.textureSetId=S?E._textureSetId:0,e.merged=S&&D,s.captureGeometry(X);let t=(s.count-1)*5,n=c.ensureCapacity(s.count);n[t]=O.indexCount??(X.indexCount||X.indexBuffer.data.length),n[t+1]=l-C,n[t+2]=O.firstIndex||0,n[t+3]=0,n[t+4]=C}return s.endBuild(),n.glData.lastVisibilityDirtyId=-1,l}draw(e,t,n,r,i,a){let o=t.glData.indexTexture;if(!o)return;let s=r!==null&&n.cull!==`off`;(s||t.glData.lastVisibilityDirtyId!==n._visibilityDirtyId)&&this._compact(t,n,s?r:null,o),this.batchTransform.uniforms.uBatchWorldMatrix=n.renderData.worldTransform,this.batchTransform.update();let c=e.gl,l=e.shader,u=e.geometry,d=e.state,f=t.commandList,p=f.count,m=t.drawData.drawCalls;for(let e=0;e<p;e++){let t=e*5;if(m[t+1]===0||m[t]===0)continue;let n=f.commands[e];n.shader.groups[0]=n.globalBindGroup,n.shader.groups[1]=i.bindGroup,n.shader.groups[2]=a,n.batchBindGroup&&(n.shader.groups[3]=n.batchBindGroup),l.bind(n.shader),u.bind(n.geometry,l._activeProgram),n.state&&d.set(n.state);let r=l._getProgramData(l._activeProgram).uniformData.uInstanceBase?.location;r!==void 0&&c.uniform1i(r,m[t+4]),u.draw(n.topology,m[t],m[t+2],m[t+1])}}_compact(e,t,n,r){let i=e.glData,a=e.commandList.count,o=e.drawData.drawCalls,s=e.view.count,c=t.storeBuffer.visible;n!==null&&t._ensureSpheres();let l=t.storeBuffer.boundingSpheres,u=i.indexStaging,d=r.data,f=n===null?null:ce(n.planesData,t.storeBuffer.data),p=f??uo,m=s,O=0;for(let e=0;e<a;e++){let t=o[e*5+4],n=e+1<a?o[(e+1)*5+4]:s,r=t;for(let e=t;e<n;e++){let t=u[e];if(c[t]!==0){if(f!==null){let e=t*4,n=l[e+3];if(n>=0){let t=l[e],r=l[e+1],i=l[e+2];if(p[0]*t+p[1]*r+p[2]*i+p[3]<-n||p[4]*t+p[5]*r+p[6]*i+p[7]<-n||p[8]*t+p[9]*r+p[10]*i+p[11]<-n||p[12]*t+p[13]*r+p[14]*i+p[15]<-n||p[16]*t+p[17]*r+p[18]*i+p[19]<-n||p[20]*t+p[21]*r+p[22]*i+p[23]<-n)continue}}d[r]!==t&&(d[r]=t,r<m&&(m=r),O=r+1),r++}}o[e*5+1]=r-t}r.upload(m,O),e.glData.lastVisibilityDirtyId=t._visibilityDirtyId}_ensureCapacity(e,t){let n=e.glData,r=n.indexTexture??=new aa(Math.max(256,t));r.ensureCapacity(t),(!n.indexStaging||n.indexStaging.length<r.data.length)&&(n.indexStaging=new Uint32Array(r.data.length))}},ts=256,ns=8,rs=32,is=256*rs*ns*ts,as={"point-list":0,"line-list":1,"line-strip":2,"triangle-list":3,"triangle-strip":4},os=new Map,ss=0;function cs(e,t,n){var r,i;let a=((t.data*rs+t._blendModeId)*ns+as[n])*ts+(r=t.polygonOffset,(i=os.get(r))===void 0&&(i=ss++,os.set(r,i)),i);return e*is+a}var ls=class{bindGroup;_meshPipe;_view3d;_renderer;_lastAtlasBufferVersion=-1;_lastMorphStoreBufferVersion=-1;constructor(e,t){this._meshPipe=e,this._view3d=e.view3d,this._renderer=t,this.bindGroup=co(t.mesh3d.batcher)}computeBatchKey(e,t){let n=e._passCache[t];return cs(n.shader.uid,n.state,n.topology)}compilePassShader(e,t,n){return this._renderer.material3d.compilePassShader(e.material,n,this._view3d,N(e),{inputs:ue(e),bind:!1,plugins:so,instanceLayout:t.instanceStoreBuffer?.layout,materialRowBitGl:R})}update(){let{atlasPool:e,geometryDataStoreBuffer:t,morphStoreBuffer:n}=this._renderer.mesh3d;e.update(),t.update(),(this._lastAtlasBufferVersion!==e.bufferVersion||this._lastMorphStoreBufferVersion!==n.bufferVersion)&&(this._lastAtlasBufferVersion=e.bufferVersion,this._lastMorphStoreBufferVersion=n.bufferVersion,this._meshPipe.invalidateDrawCaches());let r=this.bindGroup;r.setResource(this._meshPipe.bonePit.texture.source,`uBonePitTexture`),r.setResource(n.texture.source,`uMorphTexture`),r.setResource(t.texture.source,`uGeometryTexture`)}draw(e,t){let n=this._view3d,r=this._renderer,i=this._renderer.mesh3d.batcher,{passBit:a,cameraData:o,cullFrustum:s}=e,c=e.sort===`distance`,l=this.bindGroup;for(let u of this._meshPipe.batches){if(!u.renderData._worldVisible)continue;let d=u.drawLists[a];if(!d)continue;let f=d.view,p;f.count!==0&&(c?(u.isUserBatch?ir(f,o.position,u.storeBuffer.data,u.renderData.worldTransform):ri(f,u.storeBuffer.data,o.position),p=d.isDrawStale()||d.isOrderStale()):p=d.nextBuild(n._updateTick,!e.cacheable),p&&(d.claimDrawBuilt(),i.build({renderables:f,list:d,globalBindGroup:t.globalBindGroup,passBit:a,batch:u,view3d:n})),us(l,u,d),i.draw(r,d,u,s,o,l))}}destroy(){this.bindGroup.destroy()}};function us(e,t,n){e.setResource(t.storeBuffer.texture.source,`uMeshStoreTexture`),n.glData.indexTexture&&e.setResource(n.glData.indexTexture.texture.source,`uRenderInstanceTexture`),e.setResource(t.instanceStoreBuffer?.texture.source??Y.source,`uInstanceStoreTexture`)}var ds=class{static extension={type:[ae.WebGLSystem],name:`mesh3d`};_morphStoreBuffer=null;_geometryDataStoreBuffer=null;_atlasPool=null;_batcher=null;_renderer;constructor(e){this._renderer=e}createMeshAdaptor(e){return new ls(e,this._renderer)}get morphStoreBuffer(){return this._morphStoreBuffer??=new oi}get geometryDataStoreBuffer(){return this._geometryDataStoreBuffer??=new dr}get atlasPool(){return this._atlasPool??=si.from({rebaseIndices:!0})}get batcher(){return this._batcher??=new es(this._renderer.material3d)}destroy(){this._morphStoreBuffer?.destroy(),this._morphStoreBuffer=null,this._geometryDataStoreBuffer?.destroy(),this._geometryDataStoreBuffer=null,this._atlasPool=null,this._batcher=null}};function V(e){return Number.isInteger(e)?`${e}.0`:`${e}`}function ec(e){var t;return{name:`shadowGl:${e}`,structs:{ShadowData:lt},bindings:{global:{uShadowMap:`texture_depth_2d_array`,uShadowData:`array<vec4<f32>, 96>`}},gl:{header:`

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
`)}(le[e])}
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

${(t=er[e])===0?`      return shadow;`:`      if (cascadeIndex == last) {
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
  `}}}var tc={hard:ec(`hard`),pcf:ec(`pcf`),"pcf-high":ec(`pcf-high`)},nc={float32:`float`,float32x2:`vec2`,float32x3:`vec3`,float32x4:`vec4`,sint32:`int`,sint32x2:`ivec2`,sint32x3:`ivec3`,sint32x4:`ivec4`,uint32:`uint`,uint32x2:`uvec2`,uint32x3:`uvec3`,uint32x4:`uvec4`,float16x2:`vec2`,float16x4:`vec4`,unorm8x2:`vec2`,unorm8x4:`vec4`,snorm8x2:`vec2`,snorm8x4:`vec4`,uint8x2:`uvec2`,uint8x4:`uvec4`,sint8x2:`ivec2`,sint8x4:`ivec4`,unorm16x2:`vec2`,unorm16x4:`vec4`,snorm16x2:`vec2`,snorm16x4:`vec4`,uint16x2:`uvec2`,uint16x4:`uvec4`,sint16x2:`ivec2`,sint16x4:`ivec4`};function rc(e){return nc[e]||(v(`[compileAttributesGlsl] Unknown vertex format: "${e}"`),`vec4`)}function ic(e,t,n){v(`[compileAttributesGlsl] Attribute "${e}" redefined with different format: "${n}" → "${t}". Keeping original.`)}function ac(e,t={}){let{useLocations:n=!0}=t,r=new Map;for(let t of e)if(t.attributes)for(let[e,n]of Object.entries(t.attributes))r.has(e)?r.get(e)!==n&&ic(e,n,r.get(e)):r.set(e,n);let i=[],a=0;for(let[e,t]of r){let r=rc(t);n?i.push(`layout(location = ${a++}) in ${r} ${e};`):i.push(`in ${r} ${e};`)}return i.join(`
`)}var oc={collectData(e){if(e.stage===`vertex`){let t=e.data.glsl??={};t.attributes??=ac(e.bits,{useLocations:e.glslOptions?.useLocations})}},injectCode(e){return e.stage===`vertex`?{header:e.data.glsl.attributes}:{}}},H={f32:`float`,i32:`int`,u32:`uint`,"vec2<f32>":`vec2`,"vec3<f32>":`vec3`,"vec4<f32>":`vec4`,"vec2<i32>":`ivec2`,"vec3<i32>":`ivec3`,"vec4<i32>":`ivec4`,"vec2<u32>":`uvec2`,"vec3<u32>":`uvec3`,"vec4<u32>":`uvec4`},U={...H,bool:`bool`,"mat2x2<f32>":`mat2`,"mat3x3<f32>":`mat3`,"mat4x4<f32>":`mat4`,"mat2x3<f32>":`mat2x3`,"mat2x4<f32>":`mat2x4`,"mat3x2<f32>":`mat3x2`,"mat3x4<f32>":`mat3x4`,"mat4x2<f32>":`mat4x2`,"mat4x3<f32>":`mat4x3`,"texture_2d<f32>":`sampler2D`,"texture_2d<u32>":`usampler2D`,"texture_2d<i32>":`isampler2D`,"texture_2d_array<f32>":`sampler2DArray`,"texture_3d<f32>":`sampler3D`,"texture_cube<f32>":`samplerCube`,texture_depth_2d:`sampler2DShadow`,texture_depth_2d_array:`sampler2DArrayShadow`,texture_depth_cube:`samplerCubeShadow`,texture_depth_cube_array:`samplerCubeArrayShadow`,sampler:``,sampler_comparison:``};function sc(e){let t=e.match(/^array<(.+),\s*(\d+)>$/);return t?{baseType:t[1],size:t[2]}:null}function cc(e){let t=sc(e);if(t){let e=U[t.baseType]??t.baseType;return e?{glslType:e,arraySize:t.size}:null}let n=U[e];return n===void 0?e:n||null}var lc=new Set([`sampler2D`,`usampler2D`,`isampler2D`,`sampler2DArray`,`sampler3D`,`samplerCube`,`sampler2DShadow`,`sampler2DArrayShadow`,`samplerCubeShadow`,`samplerCubeArrayShadow`]);function uc(e){return`u${M(e)}`}function F(e,t){return`${e}_${t}`}function dc(e){let t=U[e];return t===void 0?e:t||e}function el(e,t,n){v(`[collectBindingsGlsl] Binding "${e}" redefined with different type: "${n}" → "${t}". Keeping original.`)}function tl(e,t,n){if(!function(e){let t=sc(e),n=t?t.baseType:e;return/^mat[234]x2</.test(n)?!t&&n===`mat2x2<f32>`:!t||n.startsWith(`vec4`)||n.startsWith(`mat`)}(n))throw Error(`[emitBindingsGlsl] Field "${t}" of uniform block "${e}" is "${n}", which std140 lays out differently from WGSL. A buffer-backed block takes scalars, vectors, mat2x2<f32>, matrices of vec3 or vec4 columns, and arrays of 16-byte elements.`);if(n===`mat2x2<f32>`)return[`  vec2 ${F(t,0)};`,`  vec2 ${F(t,1)};`];let r=cc(n);return[`  ${G(t,typeof r==`object`?r:{glslType:r})};`]}function G(e,t){return t.arraySize?`${t.glslType} ${e}[${t.arraySize}]`:`${t.glslType} ${e}`}var nl={collectData(e){let t=e.data.glsl??={};t.bindingGroups===void 0&&(t.bindingGroups=function(e,t){let n=i(t),r=Object.create(null);for(let{name:e}of n)r[e]={uniformGroups:Object.create(null),resources:Object.create(null),uniformBuffers:Object.create(null)};let a=Object.create(null);for(let t of e)if(t.structs)for(let[e,n]of Object.entries(t.structs))e in a||(a[e]=n);for(let t of e)if(t.bindings)for(let[e,n]of Object.entries(t.bindings)){if(!n)continue;let i=M(e),o=e in r;for(let{name:s,spec:c,uniformGroup:l}of ot(n,e)){let n=st(c);if(ut(n))continue;if(T(n)){if(!o)continue;let i=oe(n);if(!i){v(`[collectBindingsGlsl] Bit "${t.name}" binding "${s}" has invalid uniform buffer type: "${n}". Expected format: uniform<StructName>`);continue}let c=r[e].uniformBuffers;s in c?c[s]!==i&&el(s,i,c[s]):(c[s]=i,a[i]??={});continue}let u=cc(n);if(!u)continue;let d=typeof u==`object`,f=d?u.glslType:u,p=d?u.arraySize:void 0;if(lc.has(f)){if(o){let t=r[e].resources;s in t?t[s]!==f&&el(s,f,t[s]):t[s]=f}}else{let t=o?l:e;if(o){let n=r[e].uniformGroups[t]??=Object.create(null);s in n||(n[s]={glslType:f,arraySize:p})}if(t!==e)continue;i in a||(a[i]={});let c=a[i];c[s]&&c[s]!==n?el(s,n,c[s]):c[s]=n}}}return{groups:n,bindGroups:r,structs:a}}(e.bits,e.template),e.data.structs=t.bindingGroups.structs)},injectCode(e){let t=e.data.glsl;return t.bindings??=function(e,t){let{groups:n,bindGroups:r}=e;for(let e in r){let{uniformBuffers:n}=r[e];for(let e in n){let r=n[e];if(Object.keys(t[r]??{}).length===0)throw Error(`[emitBindingsGlsl] Binding "${e}" is "uniform<${r}>", but no bit declares fields for a "${r}" struct.`)}}let i=[];for(let e in t){let n=e.charAt(0).toLowerCase()+e.slice(1);if(r[n]?.uniformGroups[n])continue;let a=t[e];i.push(`struct ${e} {`);for(let[e,t]of Object.entries(a))i.push(`  ${dc(t)} ${e};`);i.push(`};`)}for(let{name:e,ubo:a}of n){let n=r[e],o=n.uniformGroups[e];if(o&&a){i.push(`layout(std140) uniform ${e} {`);for(let e in o)i.push(`  ${G(e,o[e])};`);i.push(`};`)}else if(o)for(let e in o)i.push(`uniform ${G(e,o[e])};`);for(let e in n.resources)i.push(`uniform ${n.resources[e]} ${e};`);for(let e in n.uniformBuffers){let r=t[n.uniformBuffers[e]];i.push(`layout(std140) uniform ${e} {`);for(let t in r)i.push(...tl(e,t,r[t]));i.push(`} ${uc(e)};`)}for(let t in n.uniformGroups){if(t===e)continue;let r=n.uniformGroups[t];for(let e in r)i.push(`uniform ${G(e,r[e])};`)}}return i.join(`
`)}(t.bindingGroups,e.data.structs),{header:t.bindings}}},rl=`{{writeOutputs}}`;function il(e){return`frag${e[0].toUpperCase()}${e.slice(1)}`}var al={collectData(e){e.templateString.includes(rl)&&(e.data.outputs=w(e.bits))},injectCode(e){let t=e.data.outputs;if(!t)return{};let n=e.outputLocations,r=[],i=[];for(let e in t)r.push(`${H[t[e]]}(0)`);for(let e=0;e<n.length;e++)t[n[e]]&&i.push(`${il(n[e])} = outputs.${n[e]};`);return{header:function(e,t){let n=[`struct Outputs {`];for(let t in e)n.push(`  ${H[e[t]]} ${t};`);n.push(`};`,``);for(let r=0;r<t.length;r++)e[t[r]]&&n.push(`layout(location = ${r}) out ${H[e[t[r]]]} ${il(t[r])};`);return n.join(`
`)}(t,n),declareOutputs:`Outputs outputs = Outputs(${r.join(`, `)});`,writeOutputs:i.join(`
`)}}},ol={collectData(e){e.data.groupMap||(e.data.groupMap=function(e,t){let n=Object.create(null),r=i(t);for(let{name:e}of r)n[e]={resources:Object.create(null),storages:Object.create(null),uniformBuffers:Object.create(null),uniformGroups:Object.create(null)};for(let t of e)if(t.bindings)for(let[e,r]of Object.entries(t.bindings)){let t=n[e];if(t)for(let{name:n,spec:i,uniformGroup:a}of ot(r,e)){let e=st(i);C.has(e)?t.resources[n]=!0:ut(e)?t.storages[n]=!0:T(e)?t.uniformBuffers[n]=!0:t.uniformGroups[a]=!0}}let a={};return r.forEach(({name:e},t)=>{let r=n[e],i={},o=0;r.uniformGroups[e]&&(i[o++]=e);for(let e in r.resources)i[o++]=e;for(let e in r.storages)i[o++]=e;for(let e in r.uniformBuffers)i[o++]=e;for(let t in r.uniformGroups)t!==e&&(i[o++]=t);a[t]=i}),a}(e.bits,e.template))}},sl={collectData(e){e.data.headers||(e.data.headers=e.bits.map(e=>e.gl?.header).filter(e=>!!(e&&/\S/.test(e))))},injectCode(e){return{header:e.data.headers.join(`
`)}}},cl=new Set([`position`,`frontFacing`,`sampleIndex`,`sampleMask`]);function ll(e){return e===`i32`||e===`u32`||e.includes(`<i32>`)||e.includes(`<u32>`)}function ul(e){return H[e]||(v(`[compileInterStageGlsl] Unknown inter-stage type: "${e}"`),`vec4`)}function dl(e,t,n){v(`[compileInterStageGlsl] Inter-stage variable "${e}" redefined with different type: "${n}" → "${t}". Keeping original.`)}function eu(e,t={}){let{useLocations:n=!0}=t,r=new Map;for(let t of e)if(t.interStage)for(let[e,n]of Object.entries(t.interStage))cl.has(e)||(r.has(e)?r.get(e)!==n&&dl(e,n,r.get(e)):r.set(e,n));let i=[],a=0;for(let[e,t]of r){let r=ul(t),o=ll(t)?`flat `:``;n?i.push(`layout(location = ${a++}) ${o}out ${r} ${e};`):i.push(`${o}out ${r} ${e};`)}let o=[];a=0;for(let[e,t]of r){let r=ul(t),i=ll(t)?`flat `:``;n?o.push(`layout(location = ${a++}) ${i}in ${r} ${e};`):o.push(`${i}in ${r} ${e};`)}return{vertex:i.join(`
`),fragment:o.join(`
`)}}var tu={collectData(e){let t=e.data.glsl??={};t.interStage??=eu(e.bits,{useLocations:e.glslOptions?.useLocations})},injectCode(e){let t=e.data.glsl.interStage;return{header:e.stage===`vertex`?t.vertex:t.fragment}}},nu={collectData(e){e.data.overrides=sr(e.bits)},injectCode(e){let t=e.glslOptions?.overrides??{};return{header:ii(e.data.overrides,t)}}},K=`#version 300 es`,ru=`precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp isampler2D;
precision highp sampler3D;
precision highp samplerCube;
precision highp sampler2DArray;
precision highp sampler2DShadow;
precision highp samplerCubeShadow;
precision highp sampler2DArrayShadow;`,iu={preCompile(e){let{templateString:t}=e;t.includes(K)?e.templateString=t.replace(K,`${K}
${ru}`):v(`[compileShader] ${e.stage===`vertex`?`Vertex`:`Fragment`} template has no '${K}' line - highp precision will not be declared.`)}},au=/\{\{(.*?)\}\}/g,ou={injectCode(e){if(!e.stage)return{};let t=cn(e.bits,`gl`,e.stage),n={};for(let[e,r]of Object.entries(t))n[e]=r.join(`
`);let r={};for(let[e,t]of Object.entries(n))r[e]=[t];return function(e,t,n){let r=ea(e),i=function(e){let t=new Set;for(let n of Object.values(e))for(let e of n)if(e)for(let n of e.matchAll(au))t.add(n[1]);return t}(t);for(let[e,a]of Object.entries(t))a.some(e=>e&&/\S/.test(e))&&!r.has(e)&&!i.has(e)&&v(`[compileShader] ${n===`vertex`?`Vertex`:`Fragment`} generated code for slot {{${e}}} but template doesn't have it.`)}(e.templateString,r,e.stage),n}};function su(e,t,n){t&&/\S/.test(t)&&!e.includes(`{{header}}`)&&v(`[compileShader] ${n===`vertex`?`Vertex`:`Fragment`} template missing {{header}} slot - bindings, attributes, and inter-stage variables will not be injected.`)}function q(e){let{bits:t,template:n,extraPlugins:r=[],inputs:i={},outputLocations:a=it,...o}=e,s=m(t),c=[iu,ol,nu,nl,tu,al,oc,sl,ou],l=[...r,...c],u={bits:s,template:n,templateString:n.gl.vertex,data:{},stage:`vertex`,glslOptions:o,inputs:i,outputLocations:a},d=li(u,l);su(n.gl.vertex,u.data.headers.join(``),`vertex`);let f={bits:s,template:n,templateString:n.gl.fragment,data:u.data,stage:`fragment`,glslOptions:o,inputs:i,outputLocations:a},p=li(f,l);return su(n.gl.fragment,f.data.headers.join(``),`fragment`),{vertex:d,fragment:p,structs:f.data.structs??{},groupMap:f.data.groupMap,bits:f.bits}}var cu={injectCode(e){let t=e.data.structs?.Material;return t?{textureGetters:function(e){return I({name:`getMaterial`,struct:`Material`,fields:e,base:`int(index)`,load:e=>`texelFetch(uMaterialStorage, ${B(e)}, 0)`})}(t),storeAccess:`Material material = getMaterial(vMaterialIndex);`}:{}}},J=uc(`material`),lu={injectCode(e){let t=e.data.structs?.Material;return t?{textureGetters:function(e){let t=[`Material getMaterial() {`,`  Material m;`];for(let n in e){let r=e[n]===`mat2x2<f32>`?`mat2(${J}.${F(n,0)}, ${J}.${F(n,1)})`:`${J}.${n}`;t.push(`  m.${n} = ${r};`)}return t.push(`  return m;`,`}`),t.join(`
`)}(t),storeAccess:`Material material = getMaterial();`}:{}}},y={name:`globalGl`,structs:{Light:ei,ShadowData:lt},bindings:{global:{uGlobalLightParams:`vec4<f32>`,uTime:`f32`,uFogColor:`vec3<f32>`,uDisplayExposure:`f32`,uFogParams:`vec3<f32>`,uExposure:`f32`,uHemisphereSky:`vec3<f32>`,uHemisphereGround:`vec3<f32>`,uHemisphereUp:`vec3<f32>`,uEnvironmentMaxMipLevel:`f32`,uLightData:`array<vec4<f32>, 128>`,uShadowData:`array<vec4<f32>, 96>`,uEnvironmentTexture:`texture_cube<f32>`,uBrdfLutTexture:`texture_2d<f32>`,uMaterialStorage:`texture_2d<u32>`,uShadowMap:`texture_depth_2d_array`,uOpaqueDepthTexture:`texture_2d<f32>`,uOpaqueColorTexture:`texture_2d<f32>`}},gl:{header:`
const float LIGHT_DIRECTIONAL = 0.0;
const float LIGHT_POINT = 1.0;
const float LIGHT_SPOT = 2.0;
`}};function _(e,t){let n=e._gpuData[t.uid];if(!n){let r=de(e._lightDataList.data,e._shadowDataList.data,{uEnvironmentMaxMipLevel:{value:0,type:`f32`}}),i=new O({global:r,uEnvironmentTexture:o.source,uBrdfLutTexture:x.EMPTY.source,uMaterialStorage:Y.source,uShadowMap:u.source,uOpaqueDepthTexture:x.EMPTY.source,uOpaqueColorTexture:x.EMPTY.source});n=new ci(r,i,{opaqueColor:{group:i,slot:`uOpaqueColorTexture`},opaqueDepth:{group:i,slot:`uOpaqueDepthTexture`},shadowMap:{group:i,slot:`uShadowMap`}}),e._gpuData[t.uid]=n}return n}function uu(e,t,n,r){let[i,a]=n?[`, int layer`,`vec3(uv, float(layer))`]:[``,`uv`],o=[`vec4 ${e}Direct(vec2 uv${i}) {`,`  return textureLod(uMaterialTexture${t}, ${a}, 0.0);`,`}`,`vec4 ${e}Grad(vec2 uv${i}, vec2 ddx, vec2 ddy) {`,`  return textureGrad(uMaterialTexture${t}, ${a}, ddx, ddy);`,`}`];return r&&o.push(`vec4 ${e}(vec2 uv${i}) {`,`  return texture(uMaterialTexture${t}, ${a});`,`}`),o}function b(e){return{collectData(t){t.bits.some(e=>e.name.startsWith(`materialBindings:`))||t.bits.unshift(Z(t.bits,e))},injectCode(e){let t=E(e.bits),n=e.inputs.textureUvSets,r=new Set(e.bits.flatMap(e=>Object.keys(e.interStage??{}))),i=[],a=[],o=e.stage===`fragment`;for(let e=0;e<t.length;e++){let{name:s,type:c}=t[e];i.push(...uu(`sample${M(s)}`,e,c===`texture_2d_array<f32>`,o));let l=n?.[e]===1?`vUV1`:`vUV`;o&&r.has(l)&&a.push(`vec2 ${s}UV = ${l};`)}return{textureGetters:i.join(`
`),material:a.join(`
  `)}}}}var du=new n({}),ed={direct:[lr,lu,b(`direct`)],merged:[lr,cu,b(`merged`)]},td={name:`layout`,outputs:{color:`vec4<f32>`},interStage:{vNormal:`vec3<f32>`,vUV:`vec2<f32>`,vPosition:`vec3<f32>`,vMaterialIndex:`u32`}},nd={bindGroups:[{name:`global`,ubo:!0},`camera`,`pipe`,`batch`],gl:{vertex:`#version 300 es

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
}`}},rd=class{static extension={type:[ae.WebGLSystem],name:`material3d`};_destroyed=!1;_renderer;_shaderCache=new Map;_materialStoreBuffer=null;constructor(e){this._renderer=e}get materialStoreBuffer(){return this._materialStoreBuffer??=new on({alignment:this._renderer.limits.minUniformBufferOffsetAlignment,rendererType:this._renderer.type})}compileViewShader(e,t){let n=q({bits:[y,W,...e],template:t,useLocations:!1});return se(n.bits,t),P.from({gl:n,groups:{},groupMap:n.groupMap})}compilePassShader(e,t,n,r,i={}){let{inputs:a,form:o=`direct`,bind:s=!0,plugins:c,instanceLayout:l,materialRowBitGl:u}=i,d=this._buildPassDescriptor(e,t,n,u,a);if(c||(rr(r),rr(d.bitsGl)),s){let t=this.materialStoreBuffer;t.register(e),t.update()}let f=this.compileShader(r,d,e,c,l,o);return s&&f.bindsMaterial&&(f.shader.groups[3]=o===`merged`?e._getMergedBindGroup():e._getBindGroup()),f}bindMaterial(e,t){e.groups[3]&&(t._refreshTextureBindings(),e.groups[3]=t._getBindGroup())}compileIsolatedShader(e,t,n){let r=q({bits:e,template:t,useLocations:!1});return P.from({gl:r,groups:n,groupMap:r.groupMap})}compileShader(e,t,n,r=[],i,a=`direct`){let o=[...e],s=``;for(let t=0;t<e.length;t++)g(e[t]),s+=`${e[t].name}|`;(t.includeGlobal??!0)&&(o.push(y),s+=`${y.name}|`),(t.includeCamera??!0)&&(o.push(W),s+=`${W.name}|`);let c=t.bitsGl,l=n._materialLayoutBit,u=X(c),d=u>=0,f=!1;for(let e=0;e<c.length;e++)e===u&&o.push(l),o.push(c[e]),f||=c[e].interStage?.vUV1!==void 0;s+=t.keyGl,i&&ta(o)&&(s+=`|inst:${i.key}`);let p=d&&f?n._textureUvSets:void 0;p&&(s+=`|uvSets:${p.join(``)}`),d&&(s+=`|${l.name}|${a}`);let m=this._shaderCache.get(s);if(!m){let e=q({bits:o,template:t.template,extraPlugins:[...d?ed[a]:[],...r],inputs:{instanceLayout:i,textureUvSets:p},useLocations:!1,overrides:t.overrides,outputLocations:t.outputLocations});if(se(e.bits,t.template),d){let t=tt(e.bits);rt(t,n),nt(t,n)}m={shader:P.from({gl:{...e,name:s},groups:{},overrides:t.overrides,groupMap:e.groupMap}),bindsMaterial:d},this._shaderCache.set(s,m)}return m}_buildPassDescriptor(e,t,n,r,i){let a=e._passes[t.bit]?.shaderDescriptor||t.descriptor?.shaderDescriptor;if(a?.template)return a;if(a&&!t.level)throw Error(`[MaterialSystemGl] The '${t.name}' pass draws ${e.constructor.name} with a shader that has no template. Give the pass a \`level\`, such as 'shape', to draw it with the material's own bits, or give the shader a template of its own.`);let o=e.fog?n._fogBit:null,s=n._toneMappingBit,c=!!i?.color&&e.vertexColors,u=un(e,s,!!o||c),d=e.getPrimaryDescriptor(n),p=r?[y,td,r,u]:[y,td,u],m=p.length;i?.normal&&p.push(na);let O=e._textureUvSets;i?.uv&&p.push(ln(i.uv)),i?.uv1&&O.includes(1)&&p.push(di(i.uv1)),e.doubleSided&&p.push(dn),e.flatShading&&p.push(at);let g=e.textures.normal,X=!!i?.tangent,v=!!i?.uv||!!i?.uv1&&O[e._slotByName.normal]===1;g&&g!==l&&v&&p.push(X?ct:sn),c&&p.push(re);let Y=e.lit;i?.billboardBit&&p.push(i.billboardBit);let Z=i?.shapeBits;if(Z)for(let e=0;e<Z.length;e++)p.push(Z[e]);for(let e=0;e<d.bitsGl.length;e++){let t=d.bitsGl[e];p.push(X?te(t):t)}e.alphaMode===`opaque`&&p.push(et),o&&p.push(o),u!==dt&&s&&p.push(e._skipsToneCurve?A:s),Y&&p.push(i?.receiveShadow!==!1&&n._hasShadows?tc[n.shadowFilter]:rn,f(s!==null));let x=t.level,C=x!==void 0&&x!==`color`,w=C?void 0:d.template,T=S(p,t,!!w),E=d.overrides;if(C){let e=m;for(let t=m;t<p.length;t++)ti(p[t],x)&&(p[e++]=p[t]);p.length=e}if(a)for(let e=0;e<a.bitsGl.length;e++)p.push(a.bitsGl[e]);let D=e._passes[t.bit]?.extraBits;if(D)for(let e=0;e<D.length;e++)p.push(D[e]);return du.update({bitsGl:p,template:w??nd,overrides:{...C&&E?cr(E,p):E,...a?.overrides},outputLocations:T,includeGlobal:!1})}destroy(){if(!this._destroyed){this._destroyed=!0;for(let{shader:e}of this._shaderCache.values())e.destroy();this._shaderCache=null,this._materialStoreBuffer?.destroy(),this._materialStoreBuffer=null}}},id=class extends nn{constructor(e){let t=d();t.depthTest=!0,t.culling=!0,t.clockwiseFrontFace=!0,t.blend=!1,super({renderer:e.renderer,name:`shadow`,description:`Renders shadow-casting scene geometry into each light shadow map.`,bit:D.SHADOW,shadowMapHandle:e.shadowMapHandle,level:`cutout`,descriptor:{state:t,shaderDescriptor:{bitsGl:[an]}}})}_applyZRangeFix=!1;render(e){let{view3d:t,lights:n}=e;this._bindShadowSource(t,this.renderTarget.depthStencilTexture);let r=this.pipe.renderer,i=t._pipesByMode[this._drawOptions.mode],a=this._drawOptions;r.colorMask.setMask(0);for(let t of n){if(!h(t))continue;let n=ie(t);for(let o=0;o<n;o++){let n=this._cascadeSlot(t,o);if(n.needsRender){r.renderTarget.bind({target:this.renderTarget,clear:!0,layer:t._shadowDataIndex+o}),a.passUid=n.uid,a.cameraData=n.cameraData,a.cullFrustum=n.cameraData.frustum;for(let t=0;t<i.length;t++)i[t].draw(a,e)}}this._completeShadowUpdate(t)}r.colorMask.setMask(15),e.activeTarget=null}},ad=0xcccccc,od=new e,Q=new j,$={x:0,y:0},sd=class{static extension={type:[ae.WebGLPipes],name:`view3d`};renderer;_viewport=new j;_managedViews;_destroyed=!1;_colorOutputDraw=null;constructor(e){this.renderer=e,this._managedViews=new or(e)}createShadowPass(e){return new id({renderer:this.renderer,shadowMapHandle:e.shadowMapHandle})}setViewport(e){this.renderer.gl.viewport(e.x,e.y,e.width,e.height)}_depthClearState=null;clearDepth(e){if(!this._depthClearState){let e=new ne;e.depthMask=!0,e.depthTest=!1,e.culling=!1,e.blend=!1,this._depthClearState=e}let t=this.renderer.gl,n=e.activeViewport;this.renderer.state.set(this._depthClearState),t.enable(t.SCISSOR_TEST),t.scissor(n.x,n.y,n.width,n.height),this.renderer.renderTarget.clear(this.renderer.renderTarget.renderTarget,k.DEPTH),t.disable(t.SCISSOR_TEST)}copyColor(e,t,n){let{target:r,viewport:i}=e;if(!r.colorTexture)return;let a=t.frame,o=t.source.resolution;$.x=Math.round(a.x*o),$.y=Math.round(a.y*o),this.renderer.renderTarget.copyToTexture(r,t,Q.copyFrom(i),Q,$),n.activeTarget=null}outputColor(e,t,n,r){let{target:i}=e;if(!i.colorTexture)return;let a=this.renderer.renderTarget;(this._colorOutputDraw??=new ai(this.renderer)).draw(this,e,t,r),a.finishRenderPass(),n.activeTarget=null}generateMips(e,t){let n=t.view3d._graph.getTexture(e,t).source;this.renderer.renderTarget.bind({target:t.defaultTarget,clear:k.NONE}),t.activeTarget=null,n.updateMipmaps()}resolveColor(){this.renderer.renderTarget.finishRenderPass()}copyDepth(e,t,n){let{target:r,viewport:i}=e;r.depthStencilTexture&&($.x=0,$.y=0,this.renderer.renderTarget.copyDepthTexture(r,t,Q.copyFrom(i),Q,$),n.activeTarget=null)}validateRenderable(){return!1}addRenderable(e,t){this.renderer.renderPipes.batch.break(t),t.add(e)}updateRenderable(){}execute(e){if(!e.isRenderable)return;let t=_(e,this.renderer),n=this.renderer.renderTarget.renderTarget;e._ensureInitialized(this.renderer,t,n.colorTexture.source.resolution),this._managedViews.track(e);let r=e.environment;r&&t.globalBindGroup.setResource(this.renderer.environment3d.getBrdfLut().source,`uBrdfLutTexture`);let i=this.renderer.environment3d.getPrefilteredEnvironment(r);t.globalBindGroup.setResource(i,`uEnvironmentTexture`),t.globalUniformGroup.uniforms.uEnvironmentMaxMipLevel=i.mipLevelCount-1;let a={view3d:e,lights:e.lights,defaultTarget:n,defaultFrontFaceInverted:!1,activeTarget:null,needsDepthClear:!0,viewport:this._viewport,activeViewport:this._viewport,globalBindGroup:t.globalBindGroup,renderer:this.renderer};if(!ni(e,a))return;let o=e._pipes;for(let e=0;e<o.length;e++)o[e].update?.(a);let s=this.renderer.material3d._materialStoreBuffer;s&&(s.update(),t.lastMaterialStoreBufferVersion!==s.bufferVersion&&(t.lastMaterialStoreBufferVersion=s.bufferVersion,e._invalidateDrawCaches()),t.globalBindGroup.setResource(s.texture.source,`uMaterialStorage`)),this.prepareView(a),e._graph.run(a)}destroy(){this._destroyed||(this._destroyed=!0,this._managedViews.destroy(),this._colorOutputDraw?.destroy(),this._colorOutputDraw=null,this._depthClearState=null)}prepareView(e){let{view3d:t,lights:n}=e;tn(t,n,_(t,this.renderer)),this._updateGlobalUniforms(t)}_updateGlobalUniforms(e){let{fog:t}=e,n=_(e,this.renderer),r=n.globalUniformGroup.uniforms;if(r.uTime=performance.now()/1e3,r.uExposure=e.exposure,r.uDisplayExposure=e.exposure**(1/2.2),t){od.setValue(t.color??ad),p(r.uFogColor,0,od,e.exposure);let n=r.uFogParams;n[0]=t.near||0,n[1]=t.far||99999999,n[2]=t.density||0}n.globalUniformGroup.update()}};t.add(r,ds,rd,sd);export{is as GL_STATE_KEY_RANGE,rd as MaterialSystemGl,es as Mesh3DBatcherGl,ls as MeshAdaptorGl,ds as MeshSystemGl,id as ShadowRenderPassGl,sd as View3DPipeGl,U as WGSL_TO_GLSL_BINDING_TYPE,H as WGSL_TO_GLSL_TYPE,q as compileGlslSource,co as createMeshPipeBindGroupGl,b as createTexturesPluginGl,I as generateGlslStructAccessor,_ as getGlobalGlData,y as globalBitGl,oc as glslAttributesPlugin,nl as glslBindingsPlugin,al as glslFragmentOutputsPlugin,ol as glslGroupMapPlugin,sl as glslHeadersPlugin,tu as glslInterStagePlugin,nu as glslOverridesPlugin,iu as glslPrecisionPlugin,ou as glslStageSlotsPlugin,sa as instanceAccessPluginGl,F as mat2ColumnMember,R as materialRowBitGl,cu as materialTextureAccessPluginGl,lu as materialUniformAccessPluginGl,so as meshPipePluginsGl,to as meshPipeVertexBitGl,N as meshShaderBitsGl,ro as morphTargetBitGl,io as morphTargetNormalBitGl,cs as packGlBatchKey,tc as shadowBitsGl,ao as skinningBitGl,uc as uniformBlockInstanceName};