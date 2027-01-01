// Core Graphics operates in the flipped view's logical points. The view supplies
// the backing transform so clipping and drawing share one coordinate system.
#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>

static CGContextRef canvas;
static unsigned clipDepth;
static NSMutableIndexSet *transparencyLayers;

static NSColor *rgba(uint32_t c) {
    return [NSColor colorWithSRGBRed:(c >> 24) / 255.0 green:((c >> 16) & 255) / 255.0
                                blue:((c >> 8) & 255) / 255.0 alpha:(c & 255) / 255.0];
}

static void shape(double x, double y, double w, double h, double r) {
    CGRect bounds = CGRectMake(x, y, w, h);
    r = MIN(r, MIN(w, h) * 0.5);
    if (r <= 0) {
        CGContextAddRect(canvas, bounds);
        return;
    }
    CGPathRef path = CGPathCreateWithRoundedRect(bounds, r, r, NULL);
    CGContextAddPath(canvas, path);
    CGPathRelease(path);
}

void hb_rect(double x, double y, double w, double h, double r, uint32_t color) {
    if (w <= 0 || h <= 0) return;
    CGContextSetFillColorWithColor(canvas, rgba(color).CGColor);
    shape(x, y, w, h, r);
    CGContextFillPath(canvas);
}

void hb_stroke(double x, double y, double w, double h, double r, double width, uint32_t color) {
    if (w <= 0 || h <= 0 || width <= 0) return;
    CGContextSetStrokeColorWithColor(canvas, rgba(color).CGColor);
    CGContextSetLineWidth(canvas, width);
    shape(x, y, w, h, r);
    CGContextStrokePath(canvas);
}

void hb_line(double x, double y, double x2, double y2, double width, uint32_t color) {
    if (width <= 0) return;
    CGContextSetStrokeColorWithColor(canvas, rgba(color).CGColor);
    CGContextSetLineWidth(canvas, width);
    CGContextMoveToPoint(canvas, x, y);
    CGContextAddLineToPoint(canvas, x2, y2);
    CGContextStrokePath(canvas);
}

void hb_clip(double x, double y, double w, double h) {
    CGContextSaveGState(canvas);
    clipDepth++;
    CGContextClipToRect(canvas, CGRectMake(x, y, MAX(w, 0), MAX(h, 0)));
}

void hb_round_clip(double x, double y, double w, double h, double radius) {
    if (w <= 0 || h <= 0 || radius <= 0) {
        hb_clip(x, y, w, h);
        return;
    }
    CGContextSaveGState(canvas);
    clipDepth++;
    shape(x, y, w, h, radius);
    CGContextClip(canvas);
}

void hb_layer(double x, double y, double scale, double alpha) {
    CGContextSaveGState(canvas);
    clipDepth++;
    if (!isfinite(scale) || !isfinite(alpha) || scale <= 0 || alpha <= 0) {
        CGContextClipToRect(canvas, CGRectZero);
        return;
    }
    if (scale != 1) {
        CGContextTranslateCTM(canvas, x, y);
        CGContextScaleCTM(canvas, scale, scale);
        CGContextTranslateCTM(canvas, -x, -y);
    }
    if (alpha < 1) {
        // Fade the group once, including overlaps between opaque children.
        if (!transparencyLayers) transparencyLayers = [NSMutableIndexSet indexSet];
        [transparencyLayers addIndex:clipDepth];
        CGContextSetAlpha(canvas, alpha);
        CGContextBeginTransparencyLayer(canvas, NULL);
    }
}

void hb_restore(void) {
    if (clipDepth) {
        if (transparencyLayers.lastIndex == clipDepth) {
            CGContextEndTransparencyLayer(canvas);
            [transparencyLayers removeIndex:clipDepth];
        }
        CGContextRestoreGState(canvas);
        clipDepth--;
    }
}

static NSURL *asset(NSString *path) {
    NSURL *root = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"assets" isDirectory:YES];
    return [root URLByAppendingPathComponent:path];
}

static NSFont *typeface(double size, uint32_t weight, uint32_t font) {
    static NSCache *fonts;
    static NSFontDescriptor *faces[4];
    if (!fonts) {
        fonts = [NSCache new];
        fonts.countLimit = 128;
        NSArray *paths = @[@"Figtree", @"Ionicons", @"Octicons", @"JetBrainsMono"];
        for (unsigned i = 0; i < 4; i++) {
            NSURL *url = asset([NSString stringWithFormat:@"fonts/%@.ttf", paths[i]]);
            NSArray *descriptors = CFBridgingRelease(CTFontManagerCreateFontDescriptorsFromURL((__bridge CFURLRef)url));
            faces[i] = descriptors.firstObject;
        }
    }
    if (font > 3) font = 0;
    NSArray *key = @[@(size), @(weight), @(font)];
    NSFont *face = [fonts objectForKey:key];
    if (!face) {
        NSFontDescriptor *descriptor = faces[font];
        if (descriptor && (font == 0 || font == 3)) {
            descriptor = [descriptor fontDescriptorByAddingAttributes:@{
                NSFontVariationAttribute: @{@(0x77676874): @(weight ?: 400)} // OpenType wght
            }];
        }
        if (descriptor) face = [NSFont fontWithDescriptor:descriptor size:size];
        if (!face) {
            NSFontWeight w = weight >= 700 ? NSFontWeightBold : weight >= 600 ? NSFontWeightSemibold :
                             weight >= 500 ? NSFontWeightMedium : NSFontWeightRegular;
            face = font == 3 ? [NSFont monospacedSystemFontOfSize:size weight:w] : [NSFont systemFontOfSize:size weight:w];
        }
        [fonts setObject:face forKey:key];
    }
    return face;
}

static CTLineRef textLine(NSString *value, NSFont *font, double tracking) CF_RETURNS_RETAINED {
    NSDictionary *style = @{NSFontAttributeName:font, (__bridge NSString *)kCTForegroundColorFromContextAttributeName:@YES};
    if (tracking != 0) {
        NSMutableDictionary *spaced = [style mutableCopy];
        spaced[(__bridge NSString *)kCTKernAttributeName] = @(tracking);
        style = spaced;
    }
    NSAttributedString *string = [[NSAttributedString alloc] initWithString:value attributes:style];
    return CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)string);
}

double hb_tracked_measure(const uint8_t *p, size_t n, double size, uint32_t weight, uint32_t font, double tracking) {
    if (!n || size <= 0) return 0;
    CTLineRef line = textLine(utf8(p, n), typeface(size, weight, font), tracking);
    double width = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
    CFRelease(line);
    return width;
}

void hb_tracked_text(const uint8_t *p, size_t n, double x, double y, double size, uint32_t weight, uint32_t color, uint32_t font, double tracking) {
    if (!n || size <= 0) return;
    NSFont *face = typeface(size, weight, font);
    CTLineRef line = textLine(utf8(p, n), face, tracking);
    CGContextSetFillColorWithColor(canvas, rgba(color).CGColor);
    CGContextSetTextMatrix(canvas, CGAffineTransformMakeScale(1, -1));
    CGContextSetTextPosition(canvas, x, y + (face.ascender + face.descender) / 2);
    CGContextSetShouldSmoothFonts(canvas, false);
    CTLineDraw(line, canvas);
    CFRelease(line);
}

double hb_measure(const uint8_t *p, size_t n, double size, uint32_t weight, uint32_t font) {
    return hb_tracked_measure(p, n, size, weight, font, 0);
}

void hb_text(const uint8_t *p, size_t n, double x, double y, double size, uint32_t weight, uint32_t color, uint32_t font) {
    hb_tracked_text(p, n, x, y, size, weight, color, font, 0);
}

static void linearGradient(CGColorSpaceRef space, NSArray *colors, CGPoint start, CGPoint end) {
    CGGradientRef gradient = CGGradientCreateWithColors(space, (__bridge CFArrayRef)colors, NULL);
    CGContextDrawLinearGradient(canvas, gradient, start, end,
        kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation);
    CGGradientRelease(gradient);
}

static void fillGradient(double x, double y, double w, double h, double x1, double y1, double x2, double y2,
                         uint32_t from, uint32_t to, BOOL symmetric) {
    if (w <= 0 || h <= 0) return;
    if (from == to || (x1 == x2 && y1 == y2)) {
        hb_rect(x, y, w, h, 0, from);
        return;
    }
    CGContextSaveGState(canvas);
    CGContextClipToRect(canvas, CGRectMake(x, y, w, h));
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    id a = (__bridge id)rgba(from).CGColor, b = (__bridge id)rgba(to).CGColor;
    linearGradient(space, symmetric ? @[a, b, a] : @[a, b],
                   CGPointMake(x1, y1), CGPointMake(x2, y2));
    CGColorSpaceRelease(space);
    CGContextRestoreGState(canvas);
}

void hb_gradient(double x, double y, double w, double h, double x1, double y1, double x2, double y2,
                 uint32_t from, uint32_t to) {
    fillGradient(x, y, w, h, x1, y1, x2, y2, from, to, NO);
}

void hb_sweep(double x, double y, double w, double h, double x1, double y1, double x2, double y2,
              uint32_t base, uint32_t peak) {
    fillGradient(x, y, w, h, x1, y1, x2, y2, base, peak, YES);
}

void hb_ramp_text(const uint8_t *p, size_t n, double x, double y, double size, uint32_t weight,
                  uint32_t color, uint32_t font, double center, double radius, uint32_t highlight,
                  double fadeStart, double fadeEnd) {
    if (!n || size <= 0) return;
    BOOL ramp = radius > 0 && color != highlight;
    BOOL fade = fadeEnd > fadeStart;
    if (!ramp && !fade) {
        hb_text(p, n, x, y, size, weight, color, font);
        return;
    }
    NSFont *face = typeface(size, weight, font);
    CTLineRef line = textLine(utf8(p, n), face, 0);
    double baseline = y + (face.ascender + face.descender) / 2;
    CGRect ink = CTLineGetBoundsWithOptions(line, kCTLineBoundsUseGlyphPathBounds);
    CGRect bounds = CGRectInset(CGRectMake(x + ink.origin.x, baseline - CGRectGetMaxY(ink),
                                            ink.size.width, ink.size.height), -1, -1);
    bounds = CGRectIntersection(bounds, CGContextGetClipBoundingBox(canvas));
    if (fade) bounds = CGRectIntersection(bounds, CGRectMake(bounds.origin.x, bounds.origin.y,
        MAX(0, fadeEnd - bounds.origin.x), bounds.size.height));
    if (CGRectIsEmpty(bounds)) { CFRelease(line); return; }
    // Only the clipped line needs a transparency group, never the whole view.
    CGContextSaveGState(canvas);
    CGContextClipToRect(canvas, bounds);
    CGContextBeginTransparencyLayerWithRect(canvas, bounds, NULL);
    CGContextSetTextMatrix(canvas, CGAffineTransformMakeScale(1, -1));
    CGContextSetTextPosition(canvas, x, baseline);
    CGContextSetShouldSmoothFonts(canvas, false);
    CGContextSetFillColorWithColor(canvas, rgba(color).CGColor);
    if (ramp) CGContextSetRGBFillColor(canvas, 1, 1, 1, 1);
    CTLineDraw(line, canvas);
    CFRelease(line);
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    if (ramp) {
        id base = (__bridge id)rgba(color).CGColor;
        CGContextSetBlendMode(canvas, kCGBlendModeSourceIn);
        linearGradient(space, @[base, (__bridge id)rgba(highlight).CGColor, base],
                       CGPointMake(center - radius, 0), CGPointMake(center + radius, 0));
    }
    if (fade) {
        CGContextSetBlendMode(canvas, kCGBlendModeDestinationIn);
        linearGradient(space, @[(__bridge id)rgba(0xffffffff).CGColor, (__bridge id)rgba(0xffffff00).CGColor],
                       CGPointMake(fadeStart, 0), CGPointMake(fadeEnd, 0));
    }
    CGColorSpaceRelease(space);
    CGContextEndTransparencyLayer(canvas);
    CGContextRestoreGState(canvas);
}

// All cache bookkeeping is on the main queue. Only decoding runs off-thread.
static NSCache *images;
static NSMutableSet<NSString *> *pending, *visibleImages, *previousImages;
static NSMutableSet<NSString *> *preloadedImages;
static NSSet<NSString *> *waitingImages;
static NSMutableDictionary<NSString *, NSValue *> *deferredImages;
static NSMutableDictionary<NSString *, NSValue *> *rasterSizes;
static dispatch_queue_t decoder;

// ImageIO may defer conversion until the first composite. Materialize the
// native pixel format here on the decoder queue, once per visible asset.
static CGImageRef decodeImage(NSURL *url, CGSize backing) CF_RETURNS_RETAINED {
    CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
    if (!src) return NULL;
    CGImageRef image = CGImageSourceCreateImageAtIndex(src, 0, NULL);
    CFRelease(src);
    if (!image) return NULL;
    size_t w = CGImageGetWidth(image), h = CGImageGetHeight(image);
    if (backing.width > 0 && backing.height > 0 && backing.width <= w && backing.height <= h) {
        w = (size_t)backing.width;
        h = (size_t)backing.height;
    }
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef bitmap = CGBitmapContextCreate(NULL, w, h, 8, 0, space,
        kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst);
    CGColorSpaceRelease(space);
    if (!bitmap) return image;
    CGContextSetBlendMode(bitmap, kCGBlendModeCopy);
    CGContextDrawImage(bitmap, CGRectMake(0, 0, w, h), image);
    CGImageRef result = CGBitmapContextCreateImage(bitmap);
    CGContextRelease(bitmap);
    CGImageRelease(image);
    return result;
}

static void retainUndamagedImages(void) {
    if (!visibleImages) visibleImages = [NSMutableSet set];
    for (NSString *path in previousImages) {
        if (visibleImages.count >= images.countLimit) break;
        if ([images objectForKey:path] || [pending containsObject:path]) [visibleImages addObject:path];
    }
}

static void finishImages(void) {
    // A warm request is valid until its next paint. A path still needed after
    // that must be referenced by the renderer, like any other bundled image.
    if (preloadedImages.count) {
        [preloadedImages minusSet:visibleImages];
        for (NSString *path in preloadedImages) {
            [deferredImages removeObjectForKey:path];
            [images removeObjectForKey:path];
            [rasterSizes removeObjectForKey:path];
        }
        [preloadedImages removeAllObjects];
    }
    [previousImages minusSet:visibleImages];
    if (waitingImages.count) [previousImages minusSet:waitingImages];
    for (NSString *path in previousImages) {
        [images removeObjectForKey:path];
        [rasterSizes removeObjectForKey:path];
    }
    previousImages = visibleImages;
    visibleImages = nil;
}

static void queueImage(NSString *path, CGSize target) {
    [pending addObject:path];
    NSURL *url = asset(path);
    dispatch_async(decoder, ^{ @autoreleasepool {
        CGImageRef image = decodeImage(url, target);
        dispatch_async(dispatch_get_main_queue(), ^{
            [pending removeObject:path];
            BOOL visible = [previousImages containsObject:path];
            BOOL awaited = [waitingImages containsObject:path];
            if (visible || awaited || [preloadedImages containsObject:path]) {
                NSUInteger bytes = image ? CGImageGetBytesPerRow(image) * CGImageGetHeight(image) : 0;
                if (target.width) rasterSizes[path] = [NSValue valueWithSize:target];
                [images setObject:image ? (__bridge id)image : NSNull.null forKey:path cost:bytes];
                if (image && visible) hb_invalidate();
            }
            if (image) CGImageRelease(image);
            while (deferredImages.count && pending.count < 32) {
                NSString *next = deferredImages.keyEnumerator.nextObject;
                CGSize size = deferredImages[next].sizeValue;
                [deferredImages removeObjectForKey:next];
                if ([waitingImages containsObject:next] || [preloadedImages containsObject:next] ||
                    [previousImages containsObject:next]) queueImage(next, size);
            }
            // Only the final completion for the current batch wakes its
            // consumer. A failed decode also removes its pending path.
            if (awaited && ![waitingImages intersectsSet:pending]) hb_wake(0);
        });
    }});
}

static id requestImage(const uint8_t *p, size_t n, double w, double h, double warmScale) {
    if (!n || n > 1024 || !isfinite(w) || !isfinite(h) || w <= 0 || h <= 0) return nil;
    NSString *path = utf8(p, n);
    NSString *ext = path.pathExtension;
    if ((![ext isEqual:@"png"] && ![ext isEqual:@"webp"]) || path.isAbsolutePath ||
        [path.pathComponents containsObject:@".."]) return nil;
    if (!images) {
        images = [NSCache new];
        images.totalCostLimit = 56 * 1024 * 1024;
        images.countLimit = 128;
        pending = [NSMutableSet set];
        preloadedImages = [NSMutableSet set];
        deferredImages = [NSMutableDictionary dictionary];
        rasterSizes = [NSMutableDictionary dictionary];
        decoder = dispatch_queue_create("app.graphics.images", DISPATCH_QUEUE_SERIAL);
    }
    BOOL warming = warmScale > 0;
    BOOL reused = !warming && [visibleImages containsObject:path];
    if (warming) {
        if (preloadedImages.count >= 32 && ![preloadedImages containsObject:path]) return nil;
        [preloadedImages addObject:path];
    } else {
        if (!visibleImages) visibleImages = [NSMutableSet set];
        [visibleImages addObject:path];
    }
    id cached = [images objectForKey:path];
    // Keep the last usable bitmap during resize. Limit each path to one
    // in-flight decode and one resident size, regardless of resize frequency.
    CGSize target = CGSizeZero;
    if ([ext isEqual:@"webp"]) {
        CGSize pixels = warming ? CGSizeMake(w * warmScale, h * warmScale)
                                : CGContextConvertSizeToDeviceSpace(canvas, CGSizeMake(w, h));
        target = CGSizeMake(round(fabs(pixels.width)), round(fabs(pixels.height)));
    }
    BOOL changed = !reused && target.width && !CGSizeEqualToSize(target, rasterSizes[path].sizeValue);
    if ((!cached || changed) && ![pending containsObject:path]) {
        if (pending.count < 32) queueImage(path, target);
        else if (warming) deferredImages[path] = [NSValue valueWithSize:target];
    }
    return cached == NSNull.null ? nil : cached;
}

void hb_preload(const uint8_t *p, size_t n, double w, double h, double scale) {
    if (isfinite(scale) && scale > 0) requestImage(p, n, w, h, scale);
}

// Close one batch of at most 32 explicitly requested bundle paths. Keep the
// batch across intervening cover paints until the caller resubmits the next
// desired set. An empty batch cancels. No remote handles participate.
uint32_t hb_preload_pending(void) {
    for (NSString *path in waitingImages) {
        if (![preloadedImages containsObject:path] && ![previousImages containsObject:path]) {
            [deferredImages removeObjectForKey:path];
            [images removeObjectForKey:path];
            [rasterSizes removeObjectForKey:path];
        }
    }
    uint32_t count = 0;
    for (NSString *path in preloadedImages) {
        if ([pending containsObject:path] || deferredImages[path]) count++;
    }
    waitingImages = count ? [preloadedImages copy] : nil;
    if (count) [preloadedImages removeAllObjects];
    return count;
}

void hb_image(const uint8_t *p, size_t n, double x, double y, double w, double h, double alpha) {
    id cached = requestImage(p, n, w, h, 0);
    if (!cached || alpha <= 0) return;
    CGContextSaveGState(canvas);
    CGContextSetAlpha(canvas, MIN(1, alpha));
    CGContextTranslateCTM(canvas, x, y + h);
    CGContextScaleCTM(canvas, 1, -1);
    CGContextDrawImage(canvas, CGRectMake(0, 0, w, h), (__bridge CGImageRef)cached);
    CGContextRestoreGState(canvas);
}

static void renderShadow(CGContextRef context, CGRect rect, double radius, double dx, double dy,
                         double blur, uint32_t color, CGFloat density) {
    // Shadow offsets are in the unflipped device frame. Keep the interior out
    // of the clip so neither the casting shape nor the shadow fills the pane.
    CGFloat r = MAX(0, MIN(radius, MIN(rect.size.width, rect.size.height) / 2));
    CGPathRef rounded = CGPathCreateWithRoundedRect(rect, r, r, NULL);
    CGContextSaveGState(context);
    CGContextAddRect(context, CGContextGetClipBoundingBox(context));
    CGContextAddPath(context, rounded);
    CGContextEOClip(context);
    // Move the opaque caster completely outside the device clip. Clipping
    // it against its own antialiased edge would leak black into the corners.
    CGRect clip = CGContextGetClipBoundingBox(context);
    if (CGRectIsEmpty(clip)) {
        CGContextRestoreGState(context);
        CGPathRelease(rounded);
        return;
    }
    CGFloat shift = ceil(MAX(0, CGRectGetMaxX(rect) - CGRectGetMinX(clip))) + 2;
    CGContextSetShadowWithColor(context, CGSizeMake((dx + shift) * density, -dy * density),
                                blur * density, rgba(color).CGColor);
    CGContextTranslateCTM(context, -shift, 0);
    CGContextSetRGBFillColor(context, 0, 0, 0, 1);
    CGContextAddPath(context, rounded);
    CGContextFillPath(context);
    CGContextRestoreGState(context);
    CGPathRelease(rounded);
}

// Only cache unscaled, pixel-aligned geometry. The outer band includes the
// offset and full blur falloff, the inner band the round corner and falloff.
static NSCache *shadowCache;

static NSArray *shadowTiles(double radius, double dx, double dy, double blur, uint32_t color,
                            CGFloat density, CGFloat pad, CGFloat cell) {
    if (!shadowCache) {
        shadowCache = [NSCache new];
        shadowCache.countLimit = 8;
        shadowCache.totalCostLimit = 4 * 1024 * 1024;
    }
    NSArray *key = @[@(radius), @(dx), @(dy), @(blur), @(color), @(density)];
    NSArray *tiles = [shadowCache objectForKey:key];
    if (tiles) return tiles;

    CGFloat edge = 2 * cell + 2;
    size_t n = (size_t)(edge * density);
    CGColorSpaceRef rgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef scratch = CGBitmapContextCreate(NULL, n, n, 8, 0, rgb,
        kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(rgb);
    if (!scratch) return nil;
    CGContextTranslateCTM(scratch, 0, n);
    CGContextScaleCTM(scratch, density, -density);
    renderShadow(scratch, CGRectMake(pad, pad, edge - pad * 2, edge - pad * 2),
                 radius, dx, dy, blur, color, density);
    CGImageRef atlas = CGBitmapContextCreateImage(scratch);
    size_t bytes = CGBitmapContextGetBytesPerRow(scratch) * n;
    CGContextRelease(scratch);
    if (!atlas) return nil;

    NSMutableArray *parts = [NSMutableArray arrayWithCapacity:8];
    CGFloat breaks[] = {0, cell, cell + 2, edge};
    for (int row = 0; row < 3; row++) {
        for (int col = 0; col < 3; col++) {
            if (row == 1 && col == 1) continue;
            CGRect crop = CGRectMake(breaks[col] * density, breaks[row] * density,
                (breaks[col + 1] - breaks[col]) * density, (breaks[row + 1] - breaks[row]) * density);
            CGImageRef tile = CGImageCreateWithImageInRect(atlas, crop);
            if (tile) [parts addObject:(__bridge_transfer id)tile];
        }
    }
    CGImageRelease(atlas);
    if (parts.count != 8) return nil;
    [shadowCache setObject:parts forKey:key cost:bytes];
    return parts;
}

void hb_shadow(double x, double y, double w, double h, double radius, double dx, double dy,
               double blur, uint32_t color) {
    if (w <= 0 || h <= 0 || !(color & 255)) return;
    radius = MAX(0, radius);
    blur = MAX(0, blur);
    CGFloat density = fabs(CGContextGetCTM(canvas).a);
    CGFloat pad = ceil(2 * blur + MAX(fabs(dx), fabs(dy))) + 2;
    CGFloat inside = ceil(radius) + pad, cell = pad + inside;
    CGRect rect = CGRectMake(x, y, w, h);
    NSArray *tiles = nil;
    if (w >= 2 * inside + 2 && h >= 2 * inside + 2 && (2 * cell + 2) * density <= 640 &&
        density >= 1 && !fmod(density, 1) && !fmod(x * density, 1) && !fmod(y * density, 1) &&
        !fmod(w * density, 1) && !fmod(h * density, 1)) {
        tiles = shadowTiles(radius, dx, dy, blur, color, density, pad, cell);
    }
    if (!tiles) {
        renderShadow(canvas, rect, radius, dx, dy, blur, color, density);
        return;
    }
    CGContextSaveGState(canvas);
    CGContextSetInterpolationQuality(canvas, kCGInterpolationNone);
    CGContextTranslateCTM(canvas, x, y + h);
    CGContextScaleCTM(canvas, 1, -1);
    CGFloat xs[] = {-pad, inside, w - inside, w + pad};
    CGFloat ys[] = {-pad, inside, h - inside, h + pad};
    int index = 0;
    for (int row = 2; row >= 0; row--) {
        for (int col = 0; col < 3; col++) {
            if (row == 1 && col == 1) continue;
            CGRect dest = CGRectMake(xs[col], ys[row], xs[col + 1] - xs[col], ys[row + 1] - ys[row]);
            CGContextDrawImage(canvas, dest, (__bridge CGImageRef)tiles[index++]);
        }
    }
    CGContextRestoreGState(canvas);
}
