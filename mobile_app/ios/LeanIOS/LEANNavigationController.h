//
//  LEANNavigationController.h
//  GoNativeIOS
//
//  Created by Weiyin He on 2/8/14.
//  Copyright (c) 2014 GoNative.io LLC. All rights reserved.
//

#import <UIKit/UIKit.h>
#import "REFrostedViewController.h"

@interface LEANNavigationController : UINavigationController
@property BOOL sidebarEnabled;
@property (nonatomic) UIColor *runtimeBarColor; // overrides the configured bar background when set
@property (nonatomic) UIColor *runtimeTextColor; // overrides the configured bar foreground when set
- (void)panGestureRecognized:(UIPanGestureRecognizer *)sender;
@end
