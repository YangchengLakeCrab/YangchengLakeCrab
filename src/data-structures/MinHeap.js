/**
 * 最小堆实现
 * 每个元素是 {id, value} 对象
 * id: 服务器标识符
 * value: 当前服务的用户数量
 */
class MinHeap {
  constructor() {
    this.heap = [];
    this.idToIndex = new Map(); // 从id到堆中索引的映射
  }

  /**
   * 获取父节点索引
   */
  parent(i) {
    return Math.floor((i - 1) / 2);
  }

  /**
   * 获取左子节点索引
   */
  left(i) {
    return 2 * i + 1;
  }

  /**
   * 获取右子节点索引
   */
  right(i) {
    return 2 * i + 2;
  }

  /**
   * 交换堆中两个元素
   */
  swap(i, j) {
    const temp = this.heap[i];
    this.heap[i] = this.heap[j];
    this.heap[j] = temp;

    // 更新id到索引的映射
    this.idToIndex.set(this.heap[i].id, i);
    this.idToIndex.set(this.heap[j].id, j);
  }

  /**
   * 向上堆化
   */
  heapifyUp(i) {
    while (i > 0 && this.heap[this.parent(i)].value > this.heap[i].value) {
      const parentIndex = this.parent(i);
      this.swap(i, parentIndex);
      i = parentIndex;
    }
  }

  /**
   * 向下堆化
   */
  heapifyDown(i) {
    let min = i;
    const left = this.left(i);
    const right = this.right(i);
    const size = this.heap.length;

    if (left < size && this.heap[left].value < this.heap[min].value) {
      min = left;
    }

    if (right < size && this.heap[right].value < this.heap[min].value) {
      min = right;
    }

    if (min !== i) {
      this.swap(i, min);
      this.heapifyDown(min);
    }
  }

  /**
   * 插入新元素
   * @param {Object} element - {id, value}
   */
  insert(element) {
    if (!element.id || typeof element.value !== 'number') {
      throw new Error('Element must have id and value properties');
    }

    if (this.idToIndex.has(element.id)) {
      throw new Error(`Element with id ${element.id} already exists`);
    }

    this.heap.push(element);
    const index = this.heap.length - 1;
    this.idToIndex.set(element.id, index);
    this.heapifyUp(index);
  }

  /**
   * 获取最小值（不删除）
   */
  peek() {
    if (this.isEmpty()) {
      return null;
    }
    return { ...this.heap[0] };
  }

  /**
   * 弹出最小值
   */
  extractMin() {
    if (this.isEmpty()) {
      return null;
    }

    const min = this.heap[0];
    const last = this.heap.pop();

    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.idToIndex.set(last.id, 0);
      this.heapifyDown(0);
    }

    this.idToIndex.delete(min.id);
    return min;
  }

  /**
   * 更新元素值
   * @param {string} id - 元素ID
   * @param {number} newValue - 新值
   */
  update(id, newValue) {
    if (!this.idToIndex.has(id)) {
      throw new Error(`Element with id ${id} not found`);
    }

    const index = this.idToIndex.get(id);
    const oldValue = this.heap[index].value;
    this.heap[index].value = newValue;

    if (newValue < oldValue) {
      this.heapifyUp(index);
    } else if (newValue > oldValue) {
      this.heapifyDown(index);
    }
  }

  /**
   * 删除元素
   * @param {string} id - 元素ID
   */
  remove(id) {
    if (!this.idToIndex.has(id)) {
      throw new Error(`Element with id ${id} not found`);
    }

    const index = this.idToIndex.get(id);
    const lastElement = this.heap.pop();

    if (index !== this.heap.length) {
      this.heap[index] = lastElement;
      this.idToIndex.set(lastElement.id, index);

      const parentIndex = this.parent(index);
      if (index > 0 && this.heap[parentIndex].value > this.heap[index].value) {
        this.heapifyUp(index);
      } else {
        this.heapifyDown(index);
      }
    }

    this.idToIndex.delete(id);
  }

  /**
   * 获取元素
   * @param {string} id - 元素ID
   */
  get(id) {
    if (!this.idToIndex.has(id)) {
      return null;
    }
    const index = this.idToIndex.get(id);
    return { ...this.heap[index] };
  }

  /**
   * 堆是否为空
   */
  isEmpty() {
    return this.heap.length === 0;
  }

  /**
   * 堆大小
   */
  size() {
    return this.heap.length;
  }

  /**
   * 清空堆
   */
  clear() {
    this.heap = [];
    this.idToIndex.clear();
  }

  /**
   * 获取所有元素
   */
  getAll() {
    return this.heap.map(item => ({ ...item }));
  }
}

module.exports = MinHeap;