/**
 * 电商首页示例页面（ArkUI / ArkTS）
 *
 * 展示 oh-inject（仓储解耦）、oh-state（三 Store 协作）、
 * oh-bridge（三 Channel 事件隔离）、oh-persist（购物车持久化）的完整联动。
 */

import { Subscribe } from '../../oh-bridge/src';
import {
  productStore,
  cartStore,
  orderStore,
  cartChannel,
  orderChannel,
  productChannel,
  type Product,
  type CartItem,
  type Order,
} from './store';

@Entry
@Component
struct ECommerceHome {
  @State products: Product[] = [];
  @State featured: Product[] = [];
  @State cartItems: CartItem[] = [];
  @State itemCount: number = 0;
  @State totalPrice: number = 0;
  @State loading: boolean = false;
  @State errorText: string = '';
  @State showCart: boolean = false;
  @State lastOrder: Order | null = null;
  @State lastEvent: string = '';
  private unsubscribers: (() => void)[] = [];

  aboutToAppear(): void {
    this.unsubscribers.push(productStore.subscribe(() => {
      this.products = productStore.state.products;
      this.featured = productStore.getGetter('featuredProducts') as Product[];
      this.loading = productStore.state.loading;
      this.errorText = productStore.state.error ?? '';
    }, { immediate: true }));

    this.unsubscribers.push(cartStore.subscribe(() => {
      this.cartItems = cartStore.state.items.slice();
      this.itemCount = cartStore.getGetter('itemCount') as number;
      this.totalPrice = cartStore.getGetter('totalPrice') as number;
    }, { immediate: true }));

    this.unsubscribers.push(orderStore.subscribe(() => {
      this.lastOrder = orderStore.getGetter('latestOrder') as Order | null;
    }, { immediate: true }));

    void productStore.callAction('fetchProducts');
    void cartStore.callAction('loadPersisted');
  }

  aboutToDisappear(): void {
    this.unsubscribers.forEach((fn) => fn());
    this.unsubscribers = [];
  }

  @Subscribe(productChannel, 'product:loaded')
  onProductLoaded(event: { count: number }) {
    this.lastEvent = `已加载 ${event.count} 件商品`;
  }

  @Subscribe(cartChannel, 'cart:updated')
  onCartUpdated(event: { itemCount: number }) {
    this.lastEvent = `购物车已更新：${event.itemCount} 件`;
  }

  @Subscribe(orderChannel, 'order:created')
  onOrderCreated(event: { order: Order }) {
    this.lastEvent = `订单已创建：${event.order.id}`;
  }

  @Builder
  ProductCard(product: Product) {
    Row({ space: 12 }) {
      Rectangle()
        .width(72)
        .height(72)
        .fill(product.color)
        .borderRadius(10)

      Column({ space: 6 }) {
        Text(product.name)
          .fontSize(15)
          .fontWeight(FontWeight.Bold)
          .layoutWeight(1)
        Text(product.category)
          .fontSize(11)
          .fontColor('#999999')
        Text(`¥${product.price}`)
          .fontSize(14)
          .fontColor('#FA2A2D')
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)

      Button('加入购物车')
        .fontSize(12)
        .onClick(() => cartStore.callAction('addItem', product))
    }
    .width('100%')
    .padding(10)
    .backgroundColor('#F5F5F5')
    .borderRadius(10)
  }

  build() {
    Column({ space: 12 }) {
      // 顶部栏
      Row {
        Text(this.showCart ? '购物车' : '电商首页')
          .fontSize(20)
          .fontWeight(FontWeight.Bold)
          .layoutWeight(1)

        Button(this.showCart ? '返回' : `购物车 (${this.itemCount})`)
          .fontSize(13)
          .backgroundColor(this.itemCount > 0 ? '#FA2A2D' : '#E5E5E5')
          .onClick(() => {
            this.showCart = !this.showCart;
          })
      }
      .width('100%')
      .padding({ top: 8, bottom: 8 })

      if (this.showCart) {
        // 购物车视图
        if (this.cartItems.length === 0) {
          Text('购物车是空的')
            .fontSize(16)
            .fontColor('#999999')
            .margin({ top: 60 })
        } else {
          List({ space: 8 }) {
            ForEach(this.cartItems, (item: CartItem) => {
              ListItem() {
                Row({ space: 10 }) {
                  Rectangle()
                    .width(48)
                    .height(48)
                    .fill(item.color)
                    .borderRadius(8)

                  Column({ space: 4 }) {
                    Text(item.name).fontSize(14).fontWeight(FontWeight.Bold)
                    Text(`¥${item.price}`).fontSize(12).fontColor('#FA2A2D')
                  }
                  .layoutWeight(1)
                  .alignItems(HorizontalAlign.Start)

                  Row({ space: 6 }) {
                    Button('-')
                      .fontSize(12)
                      .onClick(() => cartStore.callAction('updateQuantity', item.id, item.quantity - 1))
                    Text(`${item.quantity}`).fontSize(14)
                    Button('+')
                      .fontSize(12)
                      .onClick(() => cartStore.callAction('updateQuantity', item.id, item.quantity + 1))
                  }
                }
                .padding(10)
                .backgroundColor('#F5F5F5')
                .borderRadius(8)
              }
            }, (item: CartItem) => item.id)
          }
          .layoutWeight(1)
          .width('100%')
        }

        Row {
          Text(`总计: ¥${this.totalPrice}`)
            .fontSize(16)
            .fontWeight(FontWeight.Bold)
            .layoutWeight(1)
          Button('结算')
            .enabled(this.itemCount > 0)
            .onClick(async () => {
              await orderStore.callAction('createOrder');
            })
        }
        .width('100%')
        .padding(10)
        .backgroundColor('#FFFFFF')
      } else {
        // 首页视图
        if (this.loading) {
          Text('正在加载商品...')
            .fontSize(14)
            .fontColor('#999999')
        }

        if (this.errorText.length > 0) {
          Text(`加载失败: ${this.errorText}`)
            .fontSize(14)
            .fontColor('#FA2A2D')
        }

        if (this.featured.length > 0) {
          Swiper() {
            ForEach(this.featured, (product: Product) => {
              Column() {
                Rectangle()
                  .width('100%')
                  .height(160)
                  .fill(product.color)
                  .borderRadius(10)
                Text(`${product.name} · ¥${product.price}`)
                  .fontSize(14)
                  .fontColor('#FFFFFF')
                  .margin({ top: -30 })
              }
            }, (product: Product) => product.id)
          }
          .height(180)
          .width('100%')
          .indicator(true)
        }

        Text('热门商品')
          .fontSize(18)
          .fontWeight(FontWeight.Bold)
          .width('100%')

        List({ space: 10 }) {
          ForEach(this.products, (product: Product) => {
            ListItem() {
              this.ProductCard(product)
            }
          }, (product: Product) => product.id)
        }
        .layoutWeight(1)
        .width('100%')

        Row {
          Text(`总计: ¥${this.totalPrice}`)
            .fontSize(16)
            .fontWeight(FontWeight.Bold)
            .layoutWeight(1)
          Button('结算')
            .enabled(this.itemCount > 0)
            .onClick(async () => {
              await orderStore.callAction('createOrder');
            })
        }
        .width('100%')
        .padding(10)
        .backgroundColor('#FFFFFF')
      }

      if (this.lastEvent.length > 0) {
        Text(this.lastEvent)
          .fontSize(12)
          .fontColor('#00C853')
      }
      if (this.lastOrder !== null) {
        Text(`最近订单: ${this.lastOrder.id} · ¥${this.lastOrder.total}`)
          .fontSize(12)
          .fontColor('#007DFF')
      }
    }
    .width('100%')
    .height('100%')
    .padding(16)
  }
}
